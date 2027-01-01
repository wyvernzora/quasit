import type { Client } from "pg";
import { expect, it } from "vitest";

import { withPostgres } from "../../support/store/database.js";
import { insertReview } from "../../support/store/reviews.js";

import { contents, initialize, savedTables } from "./fixture.js";

const foreignKey = "23503";
const uniqueKey = "23505";
const check = "23514";

/** Two tasks, a and b, each with a version and a case with a version, all in the snapshot `both`. */
async function saveTwoTasks(session: Client) {
  await session.query(`
    INSERT INTO quasit_task_version VALUES
      ('a1', 'task a', 'a', 'typescript', 'text of a', 'digest a1'),
      ('b1', 'task b', 'b', 'typescript', 'text of b', 'digest b1');
    INSERT INTO quasit_case_version VALUES
      ('x1', 'case x', 'task a', 'text of x', 'digest x1'), ('y1', 'case y', 'task b', 'text of y', 'digest y1');
    INSERT INTO quasit_snapshot VALUES ('both', 'digest both');
    INSERT INTO quasit_snapshot_task VALUES ('both', 'task a', 'a1', 'a'), ('both', 'task b', 'b1', 'b');
    INSERT INTO quasit_snapshot_case VALUES
      ('both', 'task a', 'case x', 'x1'), ('both', 'task b', 'case y', 'y1')`);
}

/** Each statement fails on the constraint named for it, and nothing it wrote stays. */
async function expectRefused(session: Client, observer: Client, refusals: [string, string, string][]) {
  const before = await contents(observer);
  for (const [statement, code, constraint] of refusals) {
    await expect(session.query(statement), statement).rejects.toMatchObject({ code, constraint });
  }
  expect(await contents(observer)).toEqual(before);
}

withPostgres("the tables of a saved installation", url => {
  it("refuse a member of another owner, and an activation of another pair or of a test", async () => {
    const { session, observer } = await savedTables(url());
    const { live } = await initialize(session);
    await saveTwoTasks(session);
    await session.query(`
      INSERT INTO quasit_case_version VALUES ('z1', 'case z', 'task a', 'text of z', 'digest z1');
      INSERT INTO quasit_snapshot VALUES ('new', 'digest new');
      INSERT INTO quasit_settings_version VALUES ('changed', 'text', 'digest changed');
      INSERT INTO quasit_validation VALUES
        ('full', 'both', 'changed', 'full', 'checked', 1), ('test', 'both', 'changed', 'test', 'checked', 1)`);
    const taskVersion = "quasit_snapshot_task_version_id_task_id_name_fkey";
    const caseVersion = "quasit_snapshot_case_version_id_case_id_task_id_fkey";
    const validation = "quasit_activation_validation_id_snapshot_id_settings_id_va_fkey";
    await insertReview(session, "next", "full");
    const activate = (snapshotId: string, settingsId: string, validationId: string) =>
      `INSERT INTO quasit_activation (id, predecessor, snapshot_id, settings_id, validation_id, cause, actor, review_id, message)
       SELECT 'next', seq, '${snapshotId}', '${settingsId}', '${validationId}', 'publication', 'someone', 'next', ''
       FROM quasit_activation WHERE id = '${live.activationId}'`;
    await expectRefused(session, observer, [
      ["INSERT INTO quasit_snapshot_task VALUES ('new', 'task a', 'b1', 'b')", foreignKey, taskVersion],
      ["INSERT INTO quasit_snapshot_task VALUES ('new', 'task a', 'a1', 'b')", foreignKey, taskVersion],
      ["UPDATE quasit_snapshot_case SET version_id = 'y1' WHERE case_id = 'case x'", foreignKey, caseVersion],
      ["UPDATE quasit_snapshot_case SET version_id = 'z1' WHERE case_id = 'case x'", foreignKey, caseVersion],
      ["UPDATE quasit_snapshot_case SET task_id = 'task b' WHERE case_id = 'case x'", foreignKey, caseVersion],
      [activate(live.snapshotId, "changed", "full"), foreignKey, validation],
      [activate("both", live.settingsId, "full"), foreignKey, validation],
      [activate("both", "changed", live.validationId), foreignKey, validation],
      [activate("both", "changed", "test"), foreignKey, validation],
      [
        "INSERT INTO quasit_validation VALUES ('other', 'none', 'changed', 'full', '')",
        foreignKey,
        "quasit_validation_snapshot_id_fkey",
      ],
      [
        "INSERT INTO quasit_validation VALUES ('other', 'both', 'none', 'full', '')",
        foreignKey,
        "quasit_validation_settings_id_fkey",
      ],
      [activate("both", "none", "full"), foreignKey, "quasit_activation_settings_id_fkey"],
      [
        "INSERT INTO quasit_validation VALUES ('other', 'both', 'changed', 'partial', '')",
        check,
        "quasit_validation_scope_check",
      ],
      [
        "INSERT INTO quasit_validation VALUES ('other', 'both', 'changed', 'full', 'checked')",
        check,
        "quasit_validation_has_expiry",
      ],
      [
        "INSERT INTO quasit_validation VALUES ('other', 'both', 'changed', 'full', '', 1)",
        check,
        "quasit_validation_has_expiry",
      ],
    ]);
    await session.query(activate("both", "changed", "full"));
    expect((await observer.query("SELECT id FROM quasit_activation ORDER BY seq DESC")).rows).toEqual([
      { id: "next" },
      { id: live.activationId },
    ]);
  });

  it("hold each activation to who caused it, and to the kind of evidence that its cause needs", async () => {
    const { session, observer } = await savedTables(url());
    const { live } = await initialize(session);
    const pair = `'${live.snapshotId}', '${live.settingsId}'`;
    await session.query(`INSERT INTO quasit_validation VALUES
      ('whole', ${pair}, 'full', 'checked', 1), ('one change', ${pair}, 'operation', 'decided', 1)`);
    await insertReview(session, "publication", "whole");
    await insertReview(session, "rollback", "whole", "rollback");
    const activate = (cause: string, actor: string, validationId: string, predecessor = "seq") =>
      `INSERT INTO quasit_activation (id, predecessor, snapshot_id, settings_id, validation_id, cause, actor, review_id, message)
       SELECT 'next', ${predecessor}, snapshot_id, settings_id, '${validationId}', '${cause}', ${actor},
         ${["publication", "rollback"].includes(cause) ? `'${cause}', ''` : "NULL, NULL"}
       FROM quasit_activation`;
    const validation = "quasit_activation_validation_id_snapshot_id_settings_id_va_fkey";
    await expectRefused(session, observer, [
      // What proves one change of the settings is no check of the tasks, and a check is no such proof.
      [activate("publication", "'someone'", "one change"), foreignKey, validation],
      [activate("rollback", "'someone'", "one change"), foreignKey, validation],
      [activate("operation", "'someone'", "whole"), foreignKey, validation],
      [activate("operation", "NULL", "one change"), check, "quasit_activation_has_actor"],
      [activate("operation", "''", "one change"), check, "quasit_activation_has_actor"],
      [activate("start", "'someone'", "whole", "NULL"), check, "quasit_activation_has_actor"],
      [activate("start", "NULL", "whole"), check, "quasit_activation_starts_once"],
      [activate("publication", "'someone'", "whole", "NULL"), check, "quasit_activation_starts_once"],
      [activate("other", "'someone'", "whole"), check, "quasit_activation_cause_check"],
    ]);
    await session.query(activate("operation", "'someone'", "one change"));
    const written = "SELECT cause, actor, validation_scope AS scope FROM quasit_activation ORDER BY seq";
    expect((await observer.query(written)).rows).toEqual([
      { cause: "start", actor: null, scope: "full" },
      { cause: "operation", actor: "someone", scope: "operation" },
    ]);
  });

  it("let other code become live by a finished review of exactly it, and by each review once", async () => {
    const { session, observer } = await savedTables(url());
    const { live } = await initialize(session);
    await session.query(`
      INSERT INTO quasit_snapshot VALUES ('new', 'digest new');
      INSERT INTO quasit_validation VALUES ('first', 'new', '${live.settingsId}', 'full', 'checked', 1),
        ('second', 'new', '${live.settingsId}', 'full', 'checked', 1)`);
    await insertReview(session, "finished", "first");
    await insertReview(session, "open", "first");
    await insertReview(session, "of another actor", "first");
    await session.query(`
      UPDATE quasit_review SET basis = NULL WHERE id = 'open';
      UPDATE quasit_review SET actor = 'another' WHERE id = 'of another actor'`);
    const activate = (id: string, validationId: string, provenance: string) =>
      `INSERT INTO quasit_activation (id, predecessor, snapshot_id, settings_id, validation_id, actor, cause, review_id,
         message)
       SELECT '${id}', max(seq), 'new', '${live.settingsId}', '${validationId}', 'someone', ${provenance}
       FROM quasit_activation`;
    const review = "quasit_activation_review_id_cause_actor_snapshot_id_settin_fkey";
    await expectRefused(session, observer, [
      [activate("next", "first", "'publication', NULL, ''"), check, "quasit_activation_is_reviewed"],
      [activate("next", "first", "'publication', 'finished', NULL"), check, "quasit_activation_has_message"],
      [activate("next", "first", "'publication', 'open', ''"), foreignKey, review],
      [activate("next", "first", "'rollback', 'finished', ''"), foreignKey, review],
      [activate("next", "second", "'publication', 'finished', ''"), foreignKey, review],
      [activate("next", "first", "'publication', 'of another actor', ''"), foreignKey, review],
      // Evidence of a review is as good as that of an activation.
      [
        "DELETE FROM quasit_validation WHERE id = 'first'",
        foreignKey,
        "quasit_review_validation_id_snapshot_id_settings_id_valida_fkey",
      ],
      ["UPDATE quasit_review SET validation_id = NULL WHERE id = 'finished'", check, "quasit_review_finished"],
    ]);
    await session.query(activate("next", "first", "'publication', 'finished', ''"));
    await expectRefused(session, observer, [
      [activate("again", "first", "'publication', 'finished', ''"), uniqueKey, "quasit_activation_review_id_key"],
      ["DELETE FROM quasit_review WHERE id = 'finished'", foreignKey, review],
    ]);
  });

  it("refuse a second first activation, a second successor, a second head and a dangling one", async () => {
    const { session, observer } = await savedTables(url());
    const { live } = await initialize(session);
    await insertReview(session, "next", live.validationId);
    await insertReview(session, "other", live.validationId);
    const activate = (id: string, predecessor: string, provenance = `'publication', 'someone', '${id}', ''`) =>
      `INSERT INTO quasit_activation (id, predecessor, snapshot_id, settings_id, validation_id, cause, actor, review_id, message)
       SELECT '${id}', ${predecessor}, snapshot_id, settings_id, validation_id, ${provenance}
       FROM quasit_activation WHERE predecessor IS NULL`;
    await session.query(activate("next", "seq"));
    await expectRefused(session, observer, [
      [activate("other", "NULL", "'start', NULL, NULL, NULL"), uniqueKey, "quasit_activation_predecessor_key"],
      [activate("other", "seq"), uniqueKey, "quasit_activation_predecessor_key"],
      ["INSERT INTO quasit_workspace SELECT * FROM quasit_workspace", uniqueKey, "quasit_workspace_pkey"],
      [
        `INSERT INTO quasit_workspace (singleton, installation_id, draft_snapshot, live_activation)
         SELECT false, installation_id, draft_snapshot, live_activation FROM quasit_workspace`,
        check,
        "quasit_workspace_singleton_check",
      ],
      ["UPDATE quasit_workspace SET live_activation = 'none'", foreignKey, "quasit_workspace_live_activation_fkey"],
    ]);
  });

  it("refuse activations that name a later one, themselves or none", async () => {
    const { session, observer } = await savedTables(url());
    const { live } = await initialize(session);
    await insertReview(session, "one", live.validationId);
    await insertReview(session, "two", live.validationId);
    const activateTwo = (one: string, two: string) =>
      `INSERT INTO quasit_activation (id, seq, predecessor, snapshot_id, settings_id, validation_id, cause, actor,
         review_id, message)
       OVERRIDING SYSTEM VALUE
       SELECT given.*, snapshot_id, settings_id, validation_id, 'publication', 'someone', given.column1, ''
       FROM quasit_activation AS initial, LATERAL (VALUES ('one', 8, ${one}), ('two', 9, ${two})) AS given
       WHERE initial.predecessor IS NULL`;
    await expectRefused(session, observer, [
      [activateTwo("9", "8"), check, "quasit_activation_check"],
      [activateTwo("9", "initial.seq"), check, "quasit_activation_check"],
      [activateTwo("8", "initial.seq"), check, "quasit_activation_check"],
      [activateTwo("initial.seq", "7"), foreignKey, "quasit_activation_predecessor_fkey"],
    ]);
    await session.query(activateTwo("initial.seq", "8"));
    expect((await observer.query("SELECT FROM quasit_activation")).rowCount).toBe(3);
  });

  it("hold a name once in a snapshot, and a case only beside its task", async () => {
    const { session, observer } = await savedTables(url());
    await saveTwoTasks(session);
    await session.query(`
      INSERT INTO quasit_task_version VALUES ('c1', 'task c', 'a', 'typescript', 'text of c', 'digest c1');
      INSERT INTO quasit_snapshot VALUES ('new', 'digest new')`);
    await expectRefused(session, observer, [
      [
        "INSERT INTO quasit_snapshot_task VALUES ('both', 'task c', 'c1', 'a')",
        uniqueKey,
        "quasit_snapshot_task_snapshot_id_name_key",
      ],
      [
        "INSERT INTO quasit_snapshot_case VALUES ('new', 'task a', 'case x', 'x1')",
        foreignKey,
        "quasit_snapshot_case_snapshot_id_task_id_fkey",
      ],
    ]);
    await session.query("INSERT INTO quasit_snapshot_task VALUES ('new', 'task c', 'c1', 'a')");
    const named = await observer.query(
      "SELECT snapshot_id, task_id FROM quasit_snapshot_task WHERE name = 'a' ORDER BY 1",
    );
    expect(named.rows).toEqual([
      { snapshot_id: "both", task_id: "task a" },
      { snapshot_id: "new", task_id: "task c" },
    ]);
  });

  it("keep a snapshot that is live, the draft, validated or referenced, and no replaced draft", async () => {
    const { session, observer } = await savedTables(url());
    const { live } = await initialize(session);
    await saveTwoTasks(session);
    await session.query(`
      INSERT INTO quasit_snapshot VALUES ('replaced', 'digest replaced'), ('draft', 'digest draft'), ('checked', '');
      INSERT INTO quasit_validation VALUES ('test', 'checked', '${live.settingsId}', 'test', '');
      INSERT INTO quasit_snapshot_task VALUES ('replaced', 'task a', 'a1', 'a'), ('draft', 'task b', 'b1', 'b');
      INSERT INTO quasit_snapshot_case VALUES ('replaced', 'task a', 'case x', 'x1');
      UPDATE quasit_workspace SET draft_snapshot = 'draft';
      CREATE TABLE test_run (snapshot_id text REFERENCES quasit_snapshot);
      INSERT INTO test_run VALUES ('both')`);
    const versions = "SELECT id FROM quasit_task_version UNION ALL SELECT id FROM quasit_case_version ORDER BY id";
    const saved = await observer.query(versions);
    const drop = (id: string) => `DELETE FROM quasit_snapshot WHERE id = '${id}'`;
    await session.query(drop("replaced"));
    expect((await observer.query("SELECT FROM quasit_snapshot WHERE id = 'replaced'")).rowCount).toBe(0);
    await expectRefused(session, observer, [
      [drop("both"), foreignKey, "test_run_snapshot_id_fkey"],
      [drop("draft"), foreignKey, "quasit_workspace_draft_snapshot_fkey"],
      [drop("checked"), foreignKey, "quasit_validation_snapshot_id_fkey"],
      [drop(live.snapshotId), foreignKey, "quasit_validation_snapshot_id_fkey"],
      // The validation of the live one refuses first. Without its key, which comes back as this fails, the activation does.
      [
        `ALTER TABLE quasit_validation DROP CONSTRAINT quasit_validation_snapshot_id_fkey; ${drop(live.snapshotId)}`,
        foreignKey,
        "quasit_activation_snapshot_id_fkey",
      ],
    ]);
    const members = "SELECT snapshot_id, version_id FROM quasit_snapshot_case ORDER BY version_id";
    expect((await observer.query(members)).rows).toEqual([
      { snapshot_id: "both", version_id: "x1" },
      { snapshot_id: "both", version_id: "y1" },
    ]);
    expect((await observer.query(versions)).rows).toEqual(saved.rows);
    await session.query("DELETE FROM test_run");
    await session.query(drop("both"));
    expect((await observer.query("SELECT FROM quasit_snapshot WHERE id = 'both'")).rowCount).toBe(0);
    expect((await observer.query(versions)).rows).toEqual(saved.rows);
  });
});
