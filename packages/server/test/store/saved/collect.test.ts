import { Client } from "pg";
import { expect, it, onTestFinished } from "vitest";

import { codes } from "@quasit/core";

import type { Queryable } from "../../../src/store/queryable.js";
import { collectSnapshots } from "../../../src/store/saved/collect.js";
import { applySavedTables } from "../../../src/store/saved/tables.js";
import { withPostgres } from "../../support/store/database.js";

import { contents, initialize, inTransaction, savedTables } from "./fixture.js";

const foreignKey = "23503";
const lockTimeout = "55P03";
const nothing = { snapshots: 0, taskMembers: 0, caseMembers: 0, taskVersions: 0, caseVersions: 0 };

/** An installation, and tables that stand for what will reference a snapshot, a member of one or a version. */
async function installed(url: string) {
  const { session, observer } = await savedTables(url);
  const { live } = await initialize(session);
  await applySavedTables(session);
  await session.query(`
    CREATE TABLE review (snapshot_id text REFERENCES quasit_snapshot);
    CREATE TABLE "Test run" ("Snapshot" text REFERENCES quasit_snapshot);
    CREATE TABLE admission (
      task text, snapshot text, FOREIGN KEY (task, snapshot) REFERENCES quasit_snapshot_task (task_id, snapshot_id)
    );
    CREATE TABLE finding (
      snapshot text, checked text, FOREIGN KEY (snapshot, checked) REFERENCES quasit_snapshot_case
    );
    CREATE TABLE product (version_id text REFERENCES quasit_task_version)`);
  return { session, observer, live };
}

/** Snapshots of one task, each with a version of its own and a case version that all of them share. */
async function saveSnapshots(session: Client, ids: string[]) {
  await session.query("INSERT INTO quasit_case_version VALUES ('shared', 'case', 'task', 'text', 'digest')");
  for (const id of ids) {
    await session.query("INSERT INTO quasit_snapshot VALUES ($1, 'digest')", [id]);
    await session.query("INSERT INTO quasit_task_version VALUES ($1, 'task', 'name', 'typescript', 'text', 'digest')", [
      `${id} version`,
    ]);
    await session.query("INSERT INTO quasit_snapshot_task VALUES ($1, 'task', $2, 'name')", [id, `${id} version`]);
    await session.query("INSERT INTO quasit_snapshot_case VALUES ($1, 'task', 'case', 'shared')", [id]);
  }
}

const collect = (session: Client, limit: number) => inTransaction(session, () => collectSnapshots(session, limit));

async function ids(db: Queryable, table: string, column = "id") {
  const { rows } = await db.query(`SELECT ${column} AS id FROM ${table} ORDER BY 1`);
  return (rows as { id: string }[]).map(({ id }) => id);
}

/** The snapshots with all their members, except the empty one that is live. */
async function complete(db: Queryable) {
  const { rows } = await db.query(`SELECT snapshot.id FROM quasit_snapshot AS snapshot
    JOIN quasit_snapshot_task AS task ON task.snapshot_id = snapshot.id
    JOIN quasit_task_version AS version ON version.id = task.version_id
    JOIN quasit_snapshot_case AS member ON member.snapshot_id = snapshot.id
    JOIN quasit_case_version AS checked ON checked.id = member.version_id ORDER BY 1`);
  return (rows as { id: string }[]).map(({ id }) => id);
}

/** Only what is live has settings here. */
const validate = (scope: string) =>
  `INSERT INTO quasit_validation SELECT 'check', 'held', id, '${scope}', '' FROM quasit_settings_version`;

/** A table of references to the members of one kind, by the key of the snapshot and of the task or the case. */
const createMemberPins = (table: string, action: string) => `CREATE TABLE member_pin (
  snapshot text, member text, FOREIGN KEY (snapshot, member) REFERENCES ${table} ON DELETE ${action})`;

/** What came of preparing the version of `held` for one ABI, and a failed attempt to prepare it for another. */
const prepareHeld = `
  INSERT INTO quasit_task_outcome (version_id, abi, authored_digest, diagnostic)
    VALUES ('held version', 'one', 'digest', 'text');
  INSERT INTO quasit_task_attempt (version_id, abi, failures, reason) VALUES ('held version', 'other', 1, 'failed')`;

const pinUntil = (expiry: string) =>
  `INSERT INTO quasit_selection_pin VALUES ('pin', 'actor', 'held', 'context', 'review', NULL, NULL, ${expiry})`;

async function waits(session: Client, observer: Client) {
  const { processID } = session as Client & { processID: number };
  const { rowCount } = await observer.query("SELECT FROM pg_locks WHERE pid = $1 AND NOT granted", [processID]);
  return rowCount === 1;
}

async function untilItWaits(session: Client, observer: Client) {
  await expect.poll(() => waits(session, observer), { timeout: 4_000 }).toBe(true);
}

/** Another session on the tables of `session`, which ends with the test. */
async function openSession(url: string, session: Client) {
  const client = new Client({ connectionString: url });
  await client.connect();
  onTestFinished(() => client.end());
  const { rows } = await session.query<{ namespace: string }>("SELECT current_schema() AS namespace");
  await client.query(`SET search_path = ${String(rows[0]?.namespace)}`);
  return client;
}

/** Resolve once the statement of `session` waits for a lock or is over, to a function for how it ends. */
async function endedOrWaiting(statement: Promise<unknown>, session: Client, observer: Client) {
  let over = false;
  const ended = Promise.allSettled([statement]).then(([outcome]) => {
    over = true;
    return outcome;
  });
  await expect.poll(async () => over || (await waits(session, observer)), { timeout: 4_000 }).toBe(true);
  return () => ended;
}

/** Postgres's code, which the collection keeps in the cause of its own error. */
function databaseCode(error: unknown) {
  const { code, cause } = error as { code: string; cause?: { code: string } };
  return cause?.code ?? code;
}

withPostgres("the collection of saved snapshots", url => {
  it("deletes a snapshot that lost its last reference, and nothing that another one shares", async () => {
    const { session, observer, live } = await installed(url());
    await saveSnapshots(session, ["kept", "left"]);
    await session.query(`
      INSERT INTO quasit_task_version VALUES
        ('both', 'other', 'other', 'typescript', 'text of both', 'digest'),
        ('unrelated', 'unrelated', 'unrelated', 'typescript', 'text', 'digest');
      INSERT INTO quasit_case_version VALUES ('left case', 'other case', 'other', 'text', 'digest');
      INSERT INTO quasit_snapshot_task VALUES ('kept', 'other', 'both', 'other'), ('left', 'other', 'both', 'other');
      INSERT INTO quasit_snapshot_case VALUES ('left', 'other', 'other case', 'left case');
      INSERT INTO review VALUES ('kept'), ('left')`);
    expect(await collect(session, 10)).toEqual(nothing);
    await session.query("DELETE FROM review WHERE snapshot_id = 'left'");
    expect(await collect(session, 10)).toEqual({
      snapshots: 1,
      taskMembers: 2,
      caseMembers: 2,
      taskVersions: 1,
      caseVersions: 1,
    });
    expect(await ids(observer, "quasit_snapshot")).toEqual(["kept", live.snapshotId].toSorted());
    expect(await ids(observer, "quasit_task_version")).toEqual(["both", "kept version", "unrelated"]);
    expect(await ids(observer, "quasit_case_version")).toEqual(["shared"]);
    const members = await observer.query(`SELECT version.id, convert_from(authored, 'UTF8') AS text
      FROM quasit_snapshot_task JOIN quasit_task_version AS version ON version.id = version_id
      WHERE snapshot_id = 'kept' ORDER BY 1`);
    expect(members.rows).toEqual([
      { id: "both", text: "text of both" },
      { id: "kept version", text: "text" },
    ]);
  });

  it.each([
    ["a pin of a task member", "INSERT INTO admission VALUES ('task', 'held')"],
    ["a pin of a case member", "INSERT INTO finding VALUES ('held', 'case')"],
    ["a full validation", validate("full")],
    ["a validation of a test", validate("test")],
  ])("keeps a snapshot that only %s refers to", async (_, refer) => {
    const { session, observer } = await installed(url());
    await saveSnapshots(session, ["held", "left"]);
    await session.query(refer);
    await expect(collect(session, 10)).resolves.toMatchObject({ snapshots: 1 });
    expect(await complete(observer)).toEqual(["held"]);
  });

  it.each([
    ["nothing holds", "SELECT", 0],
    ["a pin holds", pinUntil("now() + interval '1 hour'"), 1],
  ])("decides on a prepared version that %s together with its products", async (_, hold, kept) => {
    const { session, observer } = await installed(url());
    await saveSnapshots(session, ["held"]);
    await session.query(`${prepareHeld}; ${hold}`);
    await expect(collect(session, 10)).resolves.toMatchObject({ snapshots: 1 - kept, taskVersions: 1 - kept });
    const rest = await Promise.all(
      ["quasit_task_outcome", "quasit_task_attempt"].map(table => ids(observer, table, "version_id")),
    );
    const held = Array.from({ length: kept }, () => "held version");
    expect([await ids(observer, "quasit_task_version"), ...rest]).toEqual([held, held, held]);
  });

  it("waits for whoever holds the head", async () => {
    const { session, observer } = await installed(url());
    await saveSnapshots(session, ["left"]);
    await observer.query("BEGIN; SELECT FROM quasit_workspace FOR UPDATE");
    const collecting = Promise.allSettled([collect(session, 10)]);
    await untilItWaits(session, observer);
    await observer.query("COMMIT");
    expect(await collecting).toMatchObject([{ status: "fulfilled", value: { snapshots: 1 } }]);
  });

  it("keeps a snapshot that is pinned while the collection waits for it", async () => {
    const { session, observer } = await installed(url());
    await saveSnapshots(session, ["free", "pinned"]);
    await observer.query("BEGIN; INSERT INTO review VALUES ('pinned')");
    const collecting = Promise.allSettled([collect(session, 10)]);
    await untilItWaits(session, observer);
    await observer.query("COMMIT");
    const [outcome] = await collecting;
    expect(await complete(observer)).toEqual(["pinned"]);
    expect(outcome).toMatchObject({ status: "fulfilled", value: { snapshots: 1, taskVersions: 1, caseVersions: 0 } });
  });

  it("refuses a pin that waits for the collection of its snapshot", async () => {
    const { session, observer } = await installed(url());
    await saveSnapshots(session, ["left"]);
    await session.query("BEGIN");
    await collectSnapshots(session, 10);
    const pinning = Promise.allSettled([observer.query("INSERT INTO review VALUES ('left')")]);
    await untilItWaits(observer, session);
    await session.query("COMMIT");
    expect(await pinning).toMatchObject([
      { status: "rejected", reason: { code: foreignKey, constraint: "review_snapshot_id_fkey" } },
    ]);
    expect(await ids(observer, "quasit_snapshot", "count(*)::int")).toEqual([1]);
    expect(await ids(observer, "review", "snapshot_id")).toEqual([]);
  });

  it.each([
    ["quasit_snapshot_task", "task", "SET NULL"],
    ["quasit_snapshot_case", "case", "SET NULL"],
    ["quasit_snapshot_task", "task", "NO ACTION"],
  ])(
    "keeps a snapshot whose member in %s, a %s, is pinned while it waits, by a key that does %s",
    async (table, member, action) => {
      const { session, observer } = await installed(url());
      await saveSnapshots(session, ["free", "pinned"]);
      await session.query(createMemberPins(table, action));
      await observer.query(`BEGIN; INSERT INTO member_pin VALUES ('pinned', '${member}')`);
      const collecting = Promise.allSettled([collect(session, 10)]);
      await untilItWaits(session, observer);
      await observer.query("COMMIT");
      const [outcome] = await collecting;
      expect({ snapshots: await complete(observer), pins: await ids(observer, "member_pin", "snapshot") }).toEqual({
        snapshots: ["pinned"],
        pins: ["pinned"],
      });
      expect(outcome).toMatchObject({ status: "fulfilled", value: { snapshots: 1, taskMembers: 1, caseMembers: 1 } });
    },
  );

  it.each([
    ["quasit_snapshot_task", "task"],
    ["quasit_snapshot_case", "case"],
  ])("refuses a pin of a row of %s that waits for the collection", async (table, member) => {
    const { session, observer } = await installed(url());
    await saveSnapshots(session, ["left"]);
    await session.query(createMemberPins(table, "CASCADE"));
    await session.query("BEGIN");
    await collectSnapshots(session, 10);
    const pinning = Promise.allSettled([observer.query(`INSERT INTO member_pin VALUES ('left', '${member}')`)]);
    await untilItWaits(observer, session);
    await session.query("COMMIT");
    expect(await pinning).toMatchObject([{ status: "rejected", reason: { code: foreignKey, table: "member_pin" } }]);
    expect(await complete(observer)).toEqual([]);
    expect(await ids(observer, "member_pin", "snapshot")).toEqual([]);
  });

  it("lets a save that holds the head end, with a foreign key that is added meanwhile", async () => {
    const { session, observer } = await installed(url());
    const other = await openSession(url(), session);
    await saveSnapshots(session, ["left", "pinned"]);
    await observer.query("BEGIN; SELECT FROM quasit_workspace FOR UPDATE");
    const collecting = Promise.allSettled([collect(session, 10)]);
    await untilItWaits(session, observer);
    // It has the lock of the settings, which the save needs too, by the time that it asks for the one of the members.
    const creating = other.query(`CREATE TABLE both_pin (settings_id text REFERENCES quasit_settings_version,
        snapshot text, task text, FOREIGN KEY (snapshot, task) REFERENCES quasit_snapshot_task ON DELETE SET NULL);
      INSERT INTO both_pin VALUES (NULL, 'pinned', 'task')`);
    const created = await endedOrWaiting(creating, other, observer);
    const saving = await Promise.allSettled([
      observer.query(`INSERT INTO quasit_settings_version VALUES ('saved', '', 'digest');
        INSERT INTO quasit_snapshot VALUES ('saved', 'digest');
        INSERT INTO quasit_snapshot_task VALUES ('saved', 'task', 'left version', 'name');
        INSERT INTO quasit_snapshot_case VALUES ('saved', 'task', 'case', 'shared');
        UPDATE quasit_workspace SET draft_snapshot = 'saved'`),
    ]);
    await observer.query("COMMIT");
    const ends = [...saving, await created(), ...(await collecting)];
    const failures = ends.map(end => (end.status === "rejected" ? databaseCode(end.reason) : "none"));
    expect(failures).toEqual(["none", "none", "none"]);
    expect(await complete(observer)).toEqual(["pinned", "saved"]);
    expect(await ids(observer, "both_pin", "snapshot")).toEqual(["pinned"]);
  });

  it("sees a foreign key that is being added when it starts", async () => {
    const { session, observer } = await installed(url());
    await saveSnapshots(session, ["free", "pinned"]);
    await observer.query(`BEGIN; ${createMemberPins("quasit_snapshot_task", "SET NULL")};
      INSERT INTO member_pin VALUES ('pinned', 'task')`);
    const collecting = Promise.allSettled([collect(session, 10)]);
    await untilItWaits(session, observer);
    await observer.query("COMMIT");
    const [outcome] = await collecting;
    expect({ snapshots: await complete(observer), pins: await ids(observer, "member_pin", "snapshot") }).toEqual({
      snapshots: ["pinned"],
      pins: ["pinned"],
    });
    expect(outcome).toMatchObject({ status: "fulfilled", value: { snapshots: 1 } });
  });

  it("refuses the pin of a table that is created while it waits", async () => {
    const { session, observer } = await installed(url());
    const other = await openSession(url(), session);
    await saveSnapshots(session, ["free", "pinned"]);
    await observer.query("BEGIN; SELECT FROM quasit_snapshot WHERE id = 'free' FOR UPDATE");
    const collecting = collect(session, 10);
    await untilItWaits(session, observer);
    const creating = other.query(`${createMemberPins("quasit_snapshot_task", "CASCADE")};
      INSERT INTO member_pin VALUES ('pinned', 'task')`);
    const created = await endedOrWaiting(creating, other, observer);
    await observer.query("COMMIT");
    expect(await collecting).toMatchObject({ snapshots: 2 });
    // Had it been fulfilled, a pin would have been committed and then deleted.
    expect(await created()).toMatchObject({ status: "rejected", reason: { code: foreignKey, table: "member_pin" } });
  });

  it("refuses a foreign key that is added before it deletes what the rows name", async () => {
    const { session, observer } = await installed(url());
    const other = await openSession(url(), session);
    await saveSnapshots(session, ["left"]);
    await observer.query("CREATE TABLE note (snapshot text, task text); INSERT INTO note VALUES ('left', 'task')");
    const addKey = `ALTER TABLE note ADD FOREIGN KEY (snapshot, task) REFERENCES quasit_snapshot_task ON DELETE CASCADE`;
    let added: (() => Promise<PromiseSettledResult<unknown>>) | undefined;
    const adding: Queryable = {
      query: async (text, values) => {
        if (text.startsWith("DELETE") && !added) {
          added = await endedOrWaiting(other.query(addKey), other, observer);
        }
        return session.query(text, values);
      },
    };
    expect(await inTransaction(session, () => collectSnapshots(adding, 10))).toMatchObject({ snapshots: 1 });
    const outcome = await added?.();
    expect(await ids(observer, "note", "snapshot")).toEqual(["left"]);
    expect(outcome).toMatchObject({ status: "rejected", reason: { code: foreignKey, table: "note" } });
  });

  it.each([
    ["quasit_snapshot", "a"],
    ["quasit_snapshot_task", "a, b"],
    ["quasit_snapshot_case", "a, b"],
    ["quasit_task_version", "a"],
    ["quasit_case_version", "a"],
  ])("lets no foreign key to %s be added while it waits for a snapshot", async (table, columns) => {
    const { session, observer } = await installed(url());
    const other = await openSession(url(), session);
    await saveSnapshots(session, ["left"]);
    await observer.query("CREATE TABLE present (a text, b text)");
    await observer.query("BEGIN; SELECT FROM quasit_snapshot WHERE id = 'left' FOR UPDATE");
    const collecting = collect(session, 10);
    await untilItWaits(session, observer);
    await other.query("SET lock_timeout = 50");
    const key = `FOREIGN KEY (${columns}) REFERENCES ${table}`;
    const outcomes = [
      ...(await Promise.allSettled([other.query(`CREATE TABLE added (a text, b text, ${key})`)])),
      ...(await Promise.allSettled([other.query(`ALTER TABLE present ADD CONSTRAINT added ${key}`)])),
    ];
    await observer.query("COMMIT");
    expect(await collecting).toMatchObject({ snapshots: 1 });
    const waited = { status: "rejected", reason: { code: lockTimeout } };
    expect(outcomes).toMatchObject([waited, waited]);
  });

  it("keeps a version that a new snapshot takes while the collection waits for it", async () => {
    const { session, observer } = await installed(url());
    await saveSnapshots(session, ["left"]);
    await observer.query(`BEGIN;
      INSERT INTO quasit_snapshot VALUES ('new', 'digest');
      INSERT INTO quasit_snapshot_task VALUES ('new', 'task', 'left version', 'name');
      INSERT INTO quasit_snapshot_case VALUES ('new', 'task', 'case', 'shared');
      INSERT INTO review VALUES ('new')`);
    const collecting = Promise.allSettled([collect(session, 10)]);
    await untilItWaits(session, observer);
    await observer.query("COMMIT");
    expect(await collecting).toMatchObject([
      { status: "fulfilled", value: { snapshots: 1, taskVersions: 0, caseVersions: 0 } },
    ]);
    expect(await complete(observer)).toEqual(["new"]);
  });

  it("keeps a task version that is pinned while the collection waits for it", async () => {
    const { session, observer } = await installed(url());
    await saveSnapshots(session, ["left"]);
    await session.query("CREATE TABLE version_pin (version_id text REFERENCES quasit_task_version ON DELETE SET NULL)");
    await observer.query("BEGIN; INSERT INTO version_pin VALUES ('left version')");
    const collecting = Promise.allSettled([collect(session, 10)]);
    await untilItWaits(session, observer);
    await observer.query("COMMIT");
    const [outcome] = await collecting;
    expect({
      versions: await ids(observer, "quasit_task_version"),
      pins: await ids(observer, "version_pin", "version_id"),
    }).toEqual({ versions: ["left version"], pins: ["left version"] });
    expect(outcome).toMatchObject({ status: "fulfilled", value: { snapshots: 1, taskVersions: 0, caseVersions: 1 } });
  });

  it("leaves all in place when it is rolled back midway, and then ends in small batches", async () => {
    const { session, observer, live } = await installed(url());
    await saveSnapshots(session, ["a", "b", "c", "draft", "old", "run"]);
    await session.query(`
      INSERT INTO quasit_validation VALUES ('old', 'old', '${live.settingsId}', 'full', '');
      INSERT INTO quasit_activation (id, predecessor, snapshot_id, settings_id, validation_id)
        SELECT 'old', seq, 'old', settings_id, 'old' FROM quasit_activation;
      INSERT INTO "Test run" VALUES ('run');
      INSERT INTO product VALUES ('a version');
      UPDATE quasit_workspace SET draft_snapshot = 'draft'`);
    const before = await contents(observer);
    const failing: Queryable = {
      query: (text, values) =>
        text.startsWith("DELETE FROM quasit_task_version")
          ? Promise.reject(new Error("cut"))
          : session.query(text, values),
    };
    await expect(inTransaction(session, () => collectSnapshots(failing, 2))).rejects.toMatchObject({
      cause: { message: "cut" },
    });
    expect(await contents(observer)).toEqual(before);
    expect(await collect(session, 2)).toMatchObject({ snapshots: 2, taskVersions: 1, caseVersions: 0 });
    expect(await complete(observer)).toEqual(["c", "draft", "old", "run"]);
    expect(await collect(session, 2)).toMatchObject({ snapshots: 1, taskVersions: 1, caseVersions: 0 });
    expect(await collect(session, 2)).toEqual(nothing);
    expect(await complete(observer)).toEqual(["draft", "old", "run"]);
    expect(await ids(observer, "quasit_task_version")).toEqual([
      "a version",
      "draft version",
      "old version",
      "run version",
    ]);
    expect(await ids(observer, "quasit_activation", "count(*)::int")).toEqual([2]);
  });

  it("deletes an invalid version that was never published once its last test is gone", async () => {
    const { session, observer } = await installed(url());
    await session.query(`
      INSERT INTO quasit_task_version VALUES ('invalid', 'task', 'name', 'typescript', 'not a task {', 'digest');
      INSERT INTO quasit_snapshot VALUES ('tested', 'digest');
      INSERT INTO quasit_snapshot_task VALUES ('tested', 'task', 'invalid', 'name');
      INSERT INTO "Test run" VALUES ('tested')`);
    expect(await collect(session, 1)).toEqual(nothing);
    await session.query('DELETE FROM "Test run"');
    expect(await collect(session, 1)).toEqual({ ...nothing, snapshots: 1, taskMembers: 1, taskVersions: 1 });
    expect(await ids(observer, "quasit_task_version")).toEqual([]);
  });

  it("refuses a bad limit, a missing head, a stricter transaction and none, and deletes nothing", async () => {
    const { session, observer } = await installed(url());
    await saveSnapshots(session, ["left"]);
    const before = await contents(observer);
    for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(collect(session, limit)).rejects.toMatchObject({ code: codes.invalid });
    }
    await expect(collectSnapshots(session, 1)).rejects.toMatchObject({ code: codes.unavailable });
    await session.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    await expect(collectSnapshots(session, 1)).rejects.toMatchObject({ code: codes.invalid });
    await session.query("ROLLBACK; BEGIN; DELETE FROM quasit_workspace");
    await expect(collectSnapshots(session, 1)).rejects.toMatchObject({ code: codes.invalid });
    await session.query("ROLLBACK");
    expect(await contents(observer)).toEqual(before);
  });
});
