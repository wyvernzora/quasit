import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { codes, type TaskRevision } from "@quasit/core";

import type { Queryable } from "../../../src/store/queryable.js";
import { applySchema } from "../../../src/store/schema.js";
import { postgresTaskRevisionStore } from "../../../src/store/task-revisions/store.js";
import { openPool, withPostgres } from "../../support/store/database.js";

const revisionOf = (character: string) => character.repeat(64);

const taskAt = (character: string, payload: TaskRevision["artifact"]["payload"] = {}): TaskRevision => ({
  revision: revisionOf(character),
  manifest: { name: "jobs/one", description: "One", driver: "typescript", input: {}, output: {} },
  artifact: { version: 1, payload },
});

withPostgres("postgresTaskRevisionStore", url => {
  let pool: Pool;

  beforeAll(async () => {
    pool = openPool(url());
    await applySchema(pool);
  });

  afterAll(() => pool.end());

  beforeEach(async () => {
    await pool.query("TRUNCATE quasit_task_revisions");
  });

  it("gives a task back as it was, with a NUL, a lone surrogate and its keys in order", async () => {
    const store = postgresTaskRevisionStore(pool);
    const task = taskAt("a", { "z\0": 'a\0b"\\,{}', 10: "\ud800", a: [null, 1.5, { y: "é", b: "NULL" }] });
    await store.keep([task]);
    const [read] = await store.read([task.revision]);
    expect(read).toStrictEqual(task);
    // Key order too, which `toStrictEqual` does not compare.
    expect(JSON.stringify(read)).toBe(JSON.stringify(task));
  });

  it("gives those of the revisions asked for that it holds", async () => {
    const store = postgresTaskRevisionStore(pool);
    await store.keep([taskAt("a"), taskAt("b"), taskAt("c")]);
    const read = await store.read([revisionOf("c"), revisionOf("d"), revisionOf("a")]);
    expect(read.map(({ revision }) => revision).sort()).toEqual([revisionOf("a"), revisionOf("c")]);
  });

  it("gives nothing when no revision is asked for", async () => {
    const store = postgresTaskRevisionStore(pool);
    await store.keep([taskAt("a")]);
    await expect(store.read([])).resolves.toEqual([]);
  });

  it("leaves a revision that it holds as it is and adds the others", async () => {
    const store = postgresTaskRevisionStore(pool);
    await store.keep([taskAt("a", { from: "first" })]);
    await store.keep([taskAt("a", { from: "second" }), taskAt("b")]);
    expect(await store.read([revisionOf("a")])).toEqual([taskAt("a", { from: "first" })]);
    expect(await store.read([revisionOf("b")])).toEqual([taskAt("b")]);
  });

  it("keeps none of the tasks if one cannot be stored", async () => {
    const store = postgresTaskRevisionStore(pool);
    const nameless = { ...taskAt("b"), revision: null } as unknown as TaskRevision;
    await expect(store.keep([taskAt("a"), nameless, taskAt("c")])).rejects.toMatchObject({ code: codes.unavailable });
    expect(await store.read([revisionOf("a"), revisionOf("c")])).toEqual([]);
  });

  it("fails as internal, and quotes nothing, on stored text that is not JSON", async () => {
    await pool.query("INSERT INTO quasit_task_revisions VALUES ($1, 'planted')", [revisionOf("a")]);
    const reading = postgresTaskRevisionStore(pool).read([revisionOf("a")]);
    const failed = { code: codes.internal, message: "A stored task revision is not JSON" };
    await expect(reading).rejects.toMatchObject(failed);
    await expect(reading).rejects.not.toHaveProperty("cause");
  });

  /** Resolves once a session of this database waits for another's transaction to end. */
  const someoneWaits = () =>
    vi.waitFor(
      async () => {
        const waiting = "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
        expect((await pool.query(waiting)).rowCount).toBe(1);
      },
      { timeout: 10_000 },
    );

  /** Insert `b`, and `c` once another session waits for `b`. */
  async function insertInTurn(client: PoolClient, whenInserted: () => Promise<void>) {
    const insert = "INSERT INTO quasit_task_revisions VALUES ($1, '{}')";
    await client.query("BEGIN");
    await client.query(insert, [revisionOf("b")]);
    await whenInserted();
    await client.query(insert, [revisionOf("c")]);
    await client.query("COMMIT");
  }

  it("does not deadlock with another writer, whatever the order it is given", async () => {
    const other = await pool.connect();
    const store = postgresTaskRevisionStore(pool);
    let keeping: Promise<void> = Promise.resolve();
    try {
      await insertInTurn(other, async () => {
        keeping = store.keep([taskAt("c"), taskAt("b")]);
        keeping.catch(() => undefined);
        await someoneWaits();
      });
      await expect(keeping).resolves.toBeUndefined();
    } finally {
      await other.query("ROLLBACK");
      other.release();
    }
  });
});

it("fails as unavailable with a fixed message that quotes no task", async () => {
  const failing: Queryable = {
    query: (_text, values) => Promise.reject(new Error("refused " + JSON.stringify(values))),
  };
  const store = postgresTaskRevisionStore(failing);
  for (const call of [() => store.keep([taskAt("a")]), () => store.read([revisionOf("a")])]) {
    await expect(call()).rejects.toMatchObject({ code: codes.unavailable, message: "Database request failed" });
  }
});
