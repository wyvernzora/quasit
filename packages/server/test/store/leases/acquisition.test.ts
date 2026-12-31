import { Client } from "pg";
import { beforeAll, expect, it, onTestFinished, vi } from "vitest";

import {
  claimLeases,
  type LeaseAcquisition,
  leaseAcquisitionSchema,
  lockLeases,
  releaseLeases,
  requireLeases,
} from "../../../src/store/leases/acquisition.js";
import { asAdmin, databaseUrl, withPostgres } from "../../support/store/database.js";

const ttlSeconds = 600;

/** How long a test waits for a session to be blocked. A test waits up to three times, and its own limit covers them. */
const blockedWithinMs = 10_000;
vi.setConfig({ testTimeout: 4 * blockedWithinMs });

const databaseNow = "(extract(epoch FROM clock_timestamp()) * 1000)::double precision";

withPostgres("lease acquisitions", (_, database) => {
  beforeAll(async () => {
    await asAdmin(`${leaseAcquisitionSchema}; CREATE TABLE marker (name text)`, database);
  });

  async function openSession() {
    const session = new Client({ connectionString: databaseUrl(database) });
    await session.connect();
    onTestFinished(() => session.end());
    return session;
  }

  /** The holder and its rival. */
  const twoSessions = () => Promise.all([openSession(), openSession()]);

  /** The caller's transaction. */
  async function transact<T>(session: Client, work: () => Promise<T>) {
    await session.query("BEGIN");
    try {
      const result = await work();
      await session.query("COMMIT");
      return result;
    } catch (error) {
      await session.query("ROLLBACK");
      throw error;
    }
  }

  const claim = (session: Client, keys: string[], limit = keys.length) =>
    transact(session, () => claimLeases(session, { keys, ttlSeconds, limit }));

  const release = (session: Client, leases: LeaseAcquisition[]) =>
    transact(session, () => releaseLeases(session, leases));

  /** The change that a caller makes under its leases. */
  const writeMarker = (session: Client, name: string, outstanding: LeaseAcquisition[]) =>
    transact(session, async () => {
      await requireLeases(session, outstanding);
      await session.query("INSERT INTO marker VALUES ($1)", [name]);
    });

  const markers = async (name: string) =>
    (await asAdmin("SELECT FROM marker WHERE name = $1", database, [name])).rowCount;

  const storedIds = async (keys: string[]) => {
    const sql = "SELECT key, id FROM quasit_lease_acquisitions WHERE key = ANY($1)";
    const { rows } = await asAdmin(sql, database, [keys]);
    return Object.fromEntries((rows as { key: string; id: string }[]).map(({ key, id }) => [key, id]));
  };

  /** Have the lease expire at the database's present time. */
  const expire = (session: Client, key: string) =>
    session.query(`UPDATE quasit_lease_acquisitions SET expires_at = ${databaseNow} WHERE key = $1`, [key]);

  async function untilBlocked(waiter: Client, blocker: Client) {
    const pidOf = (session: Client) => (session as unknown as { processID: number }).processID;
    const blockers = async () =>
      (await asAdmin("SELECT pg_blocking_pids($1) AS pids", undefined, [pidOf(waiter)])).rows as unknown[];
    await expect.poll(blockers, { timeout: blockedWithinMs }).toEqual([{ pids: [pidOf(blocker)] }]);
  }

  it("leave a lease with whoever won it after it expired, whatever the former holder does", async () => {
    const [holder, rival] = await twoSessions();
    const former = await claim(holder, ["reclaimed"]);
    await expire(rival, "reclaimed");
    const current = await claim(rival, ["reclaimed"]);
    expect(current).toHaveLength(1);

    await release(holder, former);
    expect(await storedIds(["reclaimed"])).toEqual({ reclaimed: current[0]?.id });
    await expect(writeMarker(holder, "former", former)).rejects.toMatchObject({
      code: "lease_lost",
      keys: ["reclaimed"],
    });
    expect(await markers("former")).toBe(0);
    await writeMarker(rival, "current", current);
    expect(await markers("current")).toBe(1);
  });

  it("allow no write when another outstanding lease passes to a rival while the check waits", async () => {
    const [holder, rival] = await twoSessions();
    const outstanding = await claim(holder, ["requested", "other"]);
    await rival.query("BEGIN");
    await expire(rival, "other");
    const [taken] = await claimLeases(rival, { keys: ["other"], ttlSeconds, limit: 1 });
    const refused = expect(writeMarker(holder, "queued", outstanding)).rejects.toMatchObject({
      code: "lease_lost",
      keys: ["other"],
    });
    await untilBlocked(holder, rival);
    await rival.query("COMMIT");
    await refused;
    expect(await markers("queued")).toBe(0);
    // Nothing was released for the holder.
    expect(await storedIds(["requested", "other"])).toEqual({ requested: outstanding[0]?.id, other: taken?.id });
  });

  it("cannot be released by anyone, whichever it is, until the transaction that checked them ends", async () => {
    const [holder, rival] = await twoSessions();
    const outstanding = await claim(holder, ["kept-a", "kept-b"]);
    await holder.query("BEGIN");
    await requireLeases(holder, outstanding);
    const releasing = release(
      rival,
      outstanding.filter(({ key }) => key === "kept-b"),
    );
    await untilBlocked(rival, holder);
    await holder.query("COMMIT");
    await releasing;
    expect(await storedIds(["kept-a", "kept-b"])).toEqual({ "kept-a": outstanding[0]?.id });
  });

  it("judge expiry by the time at which a transaction that waited has the lock", async () => {
    const [holder, rival] = await twoSessions();
    const outstanding = await claim(holder, ["checked"]);
    await rival.query("BEGIN");
    await rival.query("SELECT FROM quasit_lease_acquisitions FOR UPDATE");
    const refused = expect(writeMarker(holder, "late", outstanding)).rejects.toMatchObject({ keys: ["checked"] });
    await untilBlocked(holder, rival);
    // Later than the start of the check and of its transaction.
    await expire(rival, "checked");
    await rival.query("COMMIT");
    await refused;

    const [held] = await claim(holder, ["awaited"]);
    await holder.query("BEGIN");
    await holder.query("SELECT FROM quasit_lease_acquisitions FOR UPDATE");
    const claiming = claim(rival, ["awaited"]);
    await untilBlocked(rival, holder);
    await expire(holder, "awaited");
    await holder.query("COMMIT");
    const [won] = await claiming;
    expect(won?.key).toBe("awaited");
    expect(won?.id).not.toBe(held?.id);
  });

  it("go to the first free positions up to the limit, once for each key", async () => {
    const [holder, rival] = await twoSessions();
    await claim(rival, ["held"]);
    const keys = ["held", "z", "z", "b", "a"];
    expect(await claim(holder, keys, 0)).toEqual([]);
    const readNow = async () => ((await holder.query(`SELECT ${databaseNow} AS now`)).rows[0] as { now: number }).now;
    const before = await readNow();
    const won = await claim(holder, keys, 2);
    const after = await readNow();

    expect(won.map(({ key, position }) => ({ key, position }))).toEqual([
      { key: "z", position: 1 },
      { key: "b", position: 3 },
    ]);
    expect(new Set(won.map(({ id }) => id)).size).toBe(2);
    for (const { expiresAt } of won) {
      expect(Number.isInteger(expiresAt)).toBe(true);
      expect(expiresAt).toBeGreaterThanOrEqual(Math.floor(before) + ttlSeconds * 1000);
      expect(expiresAt).toBeLessThanOrEqual(after + ttlSeconds * 1000);
    }
    // The key past the limit leaves nothing behind.
    expect(Object.keys(await storedIds(["z", "b", "a"])).sort()).toEqual(["b", "z"]);
  });

  it("are refused a time to live that is not finite or is under a millisecond, before anything is locked", async () => {
    const holder = await openSession();
    for (const invalid of [NaN, Infinity, Number.MAX_VALUE, 0, -1, 0.0005]) {
      await holder.query("BEGIN");
      const claiming = claimLeases(holder, { keys: ["timeless"], ttlSeconds: invalid, limit: 1 });
      await expect(claiming, String(invalid)).rejects.toMatchObject({ code: "invalid" });
      // A key that was locked would have a row in this transaction.
      const { rowCount } = await holder.query("SELECT FROM quasit_lease_acquisitions WHERE key = 'timeless'");
      expect(rowCount).toBe(0);
      await holder.query("ROLLBACK");
    }
  });

  it("end at the expiry itself and not before", async () => {
    const [holder, rival] = await twoSessions();
    const [lease] = await claim(holder, ["edge"]);
    const outstanding = lease ? [lease] : [];
    // A function of the database's clock that these sessions find before the built-in one.
    await asAdmin(
      `CREATE SCHEMA pinned; CREATE FUNCTION pinned.clock_timestamp() RETURNS timestamptz LANGUAGE sql
       AS $$ SELECT to_timestamp(current_setting('pinned.ms')::numeric / 1000) $$`,
      database,
    );
    const pinClock = async (ms: number) => {
      for (const session of [holder, rival]) {
        await session.query(`SET search_path = pinned, pg_catalog, public; SET pinned.ms = '${String(ms)}'`);
      }
    };
    const expiresAt = lease?.expiresAt ?? 0;

    await pinClock(expiresAt - 1);
    await writeMarker(holder, "before expiry", outstanding);
    expect(await markers("before expiry")).toBe(1);
    expect(await claim(rival, ["edge"])).toEqual([]);

    await pinClock(expiresAt);
    await expect(writeMarker(holder, "at expiry", outstanding)).rejects.toMatchObject({ keys: ["edge"] });
    const won = await claim(rival, ["edge"]);
    expect(won).toMatchObject([{ key: "edge", expiresAt: expiresAt + ttlSeconds * 1000 }]);
  });

  it("are not won by a claim that is rolled back, and a rival that waited for it wins", async () => {
    const [holder, rival] = await twoSessions();
    await holder.query("BEGIN");
    const undone = await claimLeases(holder, { keys: ["undone"], ttlSeconds, limit: 1 });
    const claiming = claim(rival, ["undone"]);
    await untilBlocked(rival, holder);
    await holder.query("ROLLBACK");
    const won = await claiming;
    expect(won).toHaveLength(1);
    await expect(writeMarker(holder, "undone", undone)).rejects.toMatchObject({ code: "lease_lost" });
    expect(await storedIds(["undone"])).toEqual({ undone: won[0]?.id });
  });

  it("go to one of two rivals, and the other takes the next free key", async () => {
    const [holder, rival] = await twoSessions();
    await holder.query("BEGIN");
    const [first] = await claimLeases(holder, { keys: ["contested"], ttlSeconds, limit: 1 });
    const claiming = claim(rival, ["contested", "next"], 1);
    await untilBlocked(rival, holder);
    await holder.query("COMMIT");
    expect(await claiming).toMatchObject([{ key: "next", position: 1 }]);
    expect((await storedIds(["contested"])).contested).toBe(first?.id);
  });

  it("are locked in the order of their keys, not in the order given", async () => {
    const [waiter, blocker] = await twoSessions();
    // The later key first, so that the rows do not lie in the order of their keys. That order is of bytes, while most
    // languages put the lower-case key first.
    const outstanding = [...(await claim(waiter, ["order-a"])), ...(await claim(waiter, ["order-B"]))];
    const operations = [
      () => claim(waiter, ["order-a", "order-B"]),
      () => writeMarker(waiter, "ordered", outstanding),
      () => release(waiter, outstanding),
    ];
    const claimBeside = () =>
      transact(waiter, async () => {
        await lockLeases(waiter, ["order-a", "order-B"]);
        await claimLeases(waiter, { keys: ["order-a", "order-B"], ttlSeconds, limit: 2 });
      });
    const lockRow = "SELECT key FROM quasit_lease_acquisitions WHERE key = $1 FOR UPDATE NOWAIT";
    for (const operation of [claimBeside, ...operations]) {
      await blocker.query("BEGIN");
      await blocker.query(lockRow, ["order-B"]);
      const waiting = operation();
      await untilBlocked(waiter, blocker);
      // It waits for the first key and has not locked the second.
      expect((await blocker.query(lockRow, ["order-a"])).rowCount).toBe(1);
      await blocker.query("COMMIT");
      await waiting;
    }
    expect(await storedIds(["order-a", "order-B"])).toEqual({});
  });

  it("get a new id when the same holder wins the key again", async () => {
    const holder = await openSession();
    const first = await claim(holder, ["again"]);
    await release(holder, first);
    const second = await claim(holder, ["again"]);
    expect(second[0]?.id).not.toBe(first[0]?.id);
    await release(holder, first);
    await expect(writeMarker(holder, "again", first)).rejects.toMatchObject({ keys: ["again"] });
    await writeMarker(holder, "again", second);
    expect(await markers("again")).toBe(1);
  });
});
