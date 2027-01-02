import { expect, test } from "vitest";

import { reviewedCases } from "../../../src/review/cases/candidate.js";
import { changedRows } from "../../../src/review/changed-tasks.js";
import { savedCase } from "../../support/saved-draft.js";

const names = { task: String, case: String, workflow: String, connection: String };
const caseOf = (taskId: string, name: string) => savedCase({ taskId, name, caseId: name, versionId: "v-" + name });

test("a review has the cases of the tasks that change or of which a case does, and no others", () => {
  const late = caseOf("edited", "late");
  const early = caseOf("edited", "early");
  const added = caseOf("untouched", "added");
  const gone = caseOf("deleted", "gone");
  const changes = {
    tasks: [
      { taskId: "edited", before: "1", after: "2", fields: [] },
      { taskId: "deleted", before: "1", after: null, fields: [] },
    ],
    cases: [
      { caseId: "added", before: null, after: added, fields: [] },
      { caseId: "gone", before: gone, after: null, fields: [] },
    ],
    names: [],
  };
  const candidate = { cases: [caseOf("unchanged", "aside"), late, added, early] };
  const listed = reviewedCases(changedRows(changes, names), candidate);
  expect(listed.map(({ name }) => name)).toEqual(["early", "late", "added"]);
});
