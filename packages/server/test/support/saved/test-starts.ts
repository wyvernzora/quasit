import type { JsonObject } from "@quasit/core";

import type { SelectedCase } from "../../../src/durable/admission/selectors.js";
import type { GivenAnswer } from "../../../src/durable/frames/saved-run/body.js";
import type { TestMay } from "../../../src/saved/admit/asked.js";
import { testDigests } from "../../../src/saved/admit/test-digests.js";
import type { TestStart } from "../../../src/saved/start/start.js";
import { principal } from "../durable/saves.js";

import type { StartingWorkspace } from "./starting.js";

interface AskedTest {
  readonly may?: TestMay;
  /** Without them it is a test of the saved case. */
  readonly given?: { readonly input: JsonObject; readonly answers: readonly GivenAnswer[] };
}

/** A test that may do nothing, or this, by evidence that a check was made of just that. */
export async function provenTest(workspace: StartingWorkspace, { may, given }: AskedTest = {}) {
  const { pool, caseId, draftId, checked, proven, taskOf } = workspace;
  const root = taskOf("timed");
  const allowed = may ?? { live: [], modelGrants: [] };
  const { rows } = await pool.query(
    `SELECT case_id AS id, task_id AS "taskId", id AS version, digest FROM quasit_case_version WHERE case_id = $1`,
    [caseId],
  );
  checked.present.test = testDigests(allowed, given?.answers ?? (rows as [SelectedCase])[0]);
  const validationId = await proven({ kind: "test", root, ...(!given && { caseId }) });
  const start: TestStart = {
    ...{ kind: "test", snapshotId: draftId, validationId, root, may: allowed },
    given: given ?? { caseId },
  };
  return { ...start, actor: principal };
}
