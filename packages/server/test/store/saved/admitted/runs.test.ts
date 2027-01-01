import type { Client } from "pg";
import { expect, it } from "vitest";

import { admissionOf, insertAdmission } from "../../../../src/store/saved/admitted/runs.js";
import { applySavedTables } from "../../../../src/store/saved/tables.js";
import { liveBody, testBody } from "../../../support/saved/made-up-selectors.js";
import { withPostgres } from "../../../support/store/database.js";
import { initialize, savedTables } from "../fixture.js";

const live = liveBody.selectors;
const test = testBody.selectors;
const digest = "a".repeat(64);
const admission = { id: "r1", digest, selectors: live, workflowId: null, actor: null, admittedAt: 1.5 };

/** An installation with all that the made-up selectors name, none of which is live or the draft. */
async function installed(url: string) {
  const { session } = await savedTables(url);
  await initialize(session);
  await applySavedTables(session);
  await session.query(`
    INSERT INTO quasit_task_version VALUES ('v1', 't1', 'greet', 'typescript', 'text', 'digest');
    INSERT INTO quasit_case_version VALUES ('c1-v1', 'c1', 't1', 'text', 'digest');
    INSERT INTO quasit_snapshot VALUES ('d1', 'digest');
    INSERT INTO quasit_snapshot_task VALUES ('d1', 't1', 'v1', 'greet');
    INSERT INTO quasit_snapshot_case VALUES ('d1', 't1', 'c1', 'c1-v1');
    INSERT INTO quasit_settings_version VALUES ('s1', 'text', 'digest');
    INSERT INTO quasit_validation VALUES ('e1', 'd1', 's1', 'full', '');
    INSERT INTO quasit_validation VALUES ('o1', 'd1', 's1', 'operation', '');
    INSERT INTO quasit_activation (id, predecessor, snapshot_id, settings_id, validation_id, cause, actor)
      SELECT 'a1', seq, 'd1', 's1', 'o1', 'operation', 'someone' FROM quasit_activation;
    INSERT INTO quasit_workflow_guard VALUES ('w1', 1, 1, 0, false)`);
  return session;
}

const constraintOf = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    (error: unknown) => {
      const { constraint, cause } = error as { constraint?: string; cause?: { constraint?: string } };
      return constraint ?? cause?.constraint;
    },
  );

const removed = (session: Client, table: string, key: string, id: string) =>
  constraintOf(session.query(`DELETE FROM ${table} WHERE ${key} = $1`, [id]));

withPostgres("the admission of a run", url => {
  it("is read as it was written, once alone for each ID", async () => {
    const session = await installed(url());
    await insertAdmission(session, { ...admission, workflowId: "w1", actor: "ann@example.test" });
    await insertAdmission(session, { ...admission, id: "r2", selectors: test });
    const read = { id: "r1", digest, workflowId: "w1", selectors: live, isDeletionPlanned: false };
    expect(await admissionOf(session, "r1")).toEqual(read);
    expect(await admissionOf(session, "r2")).toEqual({ ...read, id: "r2", workflowId: null, selectors: test });
    expect(await admissionOf(session, "r3")).toBeUndefined();
    expect(await constraintOf(insertAdmission(session, admission))).toBe("quasit_run_admission_pkey");
  });

  it("keeps all that the run is proven by for as long as it is there", async () => {
    const session = await installed(url());
    await insertAdmission(session, { ...admission, workflowId: "w1" });
    await insertAdmission(session, { ...admission, id: "r2", selectors: test });
    const named = (columns: string) => `quasit_run_admission_${columns}_fkey`;
    expect(await removed(session, "quasit_activation", "id", "a1")).toBe(named("activation_id"));
    expect(await removed(session, "quasit_validation", "id", "e1")).toBe(named("validation_id"));
    expect(await removed(session, "quasit_workflow_guard", "workflow_id", "w1")).toBe(named("workflow_id"));
    expect(await removed(session, "quasit_snapshot_case", "case_id", "c1")).toBe(named("snapshot_id_case_id"));
    await session.query("DELETE FROM quasit_run_admission WHERE run_id = 'r2'");
    expect(await removed(session, "quasit_snapshot_case", "case_id", "c1")).toBeUndefined();
    expect(await removed(session, "quasit_snapshot_task", "task_id", "t1")).toBe(named("snapshot_id_root_task_id"));
    await session.query("DELETE FROM quasit_run_admission");
    expect(await removed(session, "quasit_snapshot_task", "task_id", "t1")).toBeUndefined();
  });

  it("is refused where its columns contradict each other", async () => {
    const session = await installed(url());
    const wrong = [
      [{ actor: "" }, "has_actor"],
      [{ actor: "ann", selectors: { ...live, origin: "failure" } }, "has_actor"],
      [{ workflowId: "w1", selectors: test }, "is_test"],
      [{ selectors: { ...live, origin: "trigger" } }, "has_workflow"],
      [{ workflowId: "w1", selectors: { ...live, origin: "failure" } }, "has_workflow"],
    ] as const;
    for (const [changed, constraint] of wrong) {
      const refused = await constraintOf(insertAdmission(session, { ...admission, ...changed }));
      expect(refused).toBe(`quasit_run_admission_${constraint}`);
    }
  });
});
