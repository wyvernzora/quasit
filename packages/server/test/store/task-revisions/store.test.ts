import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { codes } from "@quasit/core";

import type { Queryable } from "../../../src/store/queryable.js";
import { applySchema } from "../../../src/store/schema.js";
import { postgresTaskRevisionStore, type TaskText } from "../../../src/store/task-revisions/store.js";
import { openPool, withPostgres } from "../../support/store/database.js";

const revisionOf = (character: string) => character.repeat(64);

const textAt = (character: string, text = "{}") => ({ revision: revisionOf(character), text });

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

  it("gives a text back as it was, blanks and escapes too", async () => {
    const store = postgresTaskRevisionStore(pool);
    const kept = textAt("a", ' { "z\\u0000": "a\\\\\\"{}",\n"10": "\\ud800", "é": "NULL" }\t');
    await store.keep([kept]);
    expect(await store.read([kept.revision])).toEqual([kept]);
  });

  it("gives those of the revisions asked for that it holds", async () => {
    const store = postgresTaskRevisionStore(pool);
    await store.keep([textAt("a"), textAt("b"), textAt("c")]);
    const read = await store.read([revisionOf("c"), revisionOf("d"), revisionOf("a")]);
    expect(read.map(({ revision }) => revision).sort()).toEqual([revisionOf("a"), revisionOf("c")]);
  });

  it("gives nothing when no revision is asked for", async () => {
    const store = postgresTaskRevisionStore(pool);
    await store.keep([textAt("a")]);
    await expect(store.read([])).resolves.toEqual([]);
  });

  it("leaves a revision that it holds as it is and adds the others", async () => {
    const store = postgresTaskRevisionStore(pool);
    await store.keep([textAt("a", "first")]);
    await store.keep([textAt("a", "second"), textAt("b")]);
    expect(await store.read([revisionOf("a")])).toEqual([textAt("a", "first")]);
    expect(await store.read([revisionOf("b")])).toEqual([textAt("b")]);
  });

  it("keeps none of the tasks if one cannot be stored", async () => {
    const store = postgresTaskRevisionStore(pool);
    const nameless = { ...textAt("b"), revision: null } as unknown as TaskText;
    await expect(store.keep([textAt("a"), nameless, textAt("c")])).rejects.toMatchObject({ code: codes.unavailable });
    expect(await store.read([revisionOf("a"), revisionOf("c")])).toEqual([]);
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
        keeping = store.keep([textAt("c"), textAt("b")]);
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
  for (const call of [() => store.keep([textAt("a")]), () => store.read([revisionOf("a")])]) {
    await expect(call()).rejects.toMatchObject({ code: codes.unavailable, message: "Database request failed" });
  }
});
