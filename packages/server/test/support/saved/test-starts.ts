import type { AskedTest } from "../../../src/saved/admit/asked.js";
import { principal } from "../durable/saves.js";

import type { StartingWorkspace } from "./starting.js";

/** A test of the saved case that may do nothing, or this, by the check that was made of just that. */
export async function provenTest(
  { caseId, draftId, proven, taskOf }: StartingWorkspace,
  asked: Partial<Pick<AskedTest, "root" | "may" | "given">> = {},
) {
  const may = { live: [], modelGrants: [] };
  const test = { kind: "test", root: taskOf("timed"), may, given: { caseId }, ...asked } as const;
  return { ...test, snapshotId: draftId, validationId: await proven(test), actor: principal };
}
