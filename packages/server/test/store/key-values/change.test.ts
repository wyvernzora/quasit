import { Client } from "pg";
import { beforeAll, expect, it, onTestFinished } from "vitest";

import { deleteLockedEntry, lockEntry, setLockedEntry } from "../../../src/store/key-values/change.js";
import { postgresKeyValueStore } from "../../../src/store/key-values/store.js";
import { applySchema } from "../../../src/store/schema.js";
import { asAdmin, databaseUrl, openPool, withPostgres } from "../../support/store/database.js";

const databaseNow = "(extract(epoch FROM clock_timestamp()) * 1000)::double precision";
const patience = { timeout: 10_000 };

withPostgres("changes of locked entries", (_, database) => {
  let pool: ReturnType<typeof openPool>;
  beforeAll(async () => {
    pool = openPool(databaseUrl(database));
    await applySchema(pool);
    return () => pool.end();
  });

  async function openSession() {
    const session = new Client({ connectionString: databaseUrl(database) });
    await session.connect();
    onTestFinished(() => session.end());
    return session;
  }

  const rows = async (namespace: string) =>
    (
      await asAdmin("SELECT key, value, expires_at FROM quasit_kv WHERE namespace = $1 ORDER BY key", database, [
        namespace,
      ])
    ).rows as { key: string; value: string; expires_at: number | null }[];

  const isBlocked = (session: Client) =>
    expect
      .poll(async () => {
        const pid = (session as unknown as { processID: number }).processID;
        return (await asAdmin("SELECT cardinality(pg_blocking_pids($1)) AS count", undefined, [pid])).rows as unknown[];
      }, patience)
      .toEqual([{ count: 1 }]);

  it.each(["absent", "present"])(
    "wait for each other for an entry that is %s, and count its time from then",
    async which => {
      const entry = { namespace: which, key: "one" };
      if (which === "present") {
        await postgresKeyValueStore(pool).set(which, "one", "before");
      }
      const [first, second] = await Promise.all([openSession(), openSession()]);
      await first.query("BEGIN");
      await lockEntry(first, entry);
      await second.query("BEGIN");
      const locking = lockEntry(second, entry);
      await isBlocked(second);
      await setLockedEntry(first, entry, "first");
      const { now } = (await first.query(`SELECT ${databaseNow} AS now`)).rows[0] as { now: number };
      await first.query("COMMIT");
      await locking;
      await setLockedEntry(second, entry, "second", 60);
      await second.query("COMMIT");
      const [row] = await rows(which);
      expect(row).toMatchObject({ key: "one", value: '"second"' });
      expect(row?.expires_at).toBeGreaterThanOrEqual(Math.floor(now) + 60_000);
    },
  );

  it("replace value and expiry, remove what expired and leave other namespaces alone", async () => {
    const session = await openSession();
    const store = postgresKeyValueStore(pool);
    await store.set("swept", "gone", 1, -1);
    await store.set("swept", "kept", 1);
    await store.set("own", "one", 1, 60);
    await store.set("beside", "one", 1);
    const entry = { namespace: "own", key: "one" };
    await session.query("BEGIN");
    await lockEntry(session, entry);
    await setLockedEntry(session, entry, null);
    await session.query("COMMIT");
    expect(await rows("own")).toEqual([{ key: "one", value: "null", expires_at: null }]);
    expect((await rows("swept")).map(({ key }) => key)).toEqual(["kept"]);
    await session.query("BEGIN");
    await lockEntry(session, entry);
    await deleteLockedEntry(session, entry);
    await session.query("COMMIT");
    expect(await rows("own")).toEqual([]);
    expect(await rows("beside")).toHaveLength(1);
  });

  it("leave nothing when the transaction is rolled back, or deletes an entry that never was", async () => {
    const session = await openSession();
    const entry = { namespace: "nothing", key: "one" };
    for (const end of ["ROLLBACK", "COMMIT"]) {
      await session.query("BEGIN");
      await lockEntry(session, entry);
      await deleteLockedEntry(session, entry);
      await session.query(end);
      expect(await rows("nothing"), end).toEqual([]);
    }
  });

  it("refuse text that the database would change, before anything is locked", async () => {
    const session = await openSession();
    for (const key of ["a\0b", "\ud800"]) {
      await expect(lockEntry(session, { namespace: "a", key })).rejects.toMatchObject({ code: "invalid" });
    }
  });
});
