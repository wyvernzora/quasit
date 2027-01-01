import { expect, test } from "vitest";

import { WorkflowsTable } from "../../../src/workflows/list/table.js";
import { markup, textOf } from "../../support/markup.js";
import { workflowOf } from "../../support/settings-api.js";

test.each([
  ["what is not read yet", undefined, undefined, /nightly — @daily , UTC — /],
  ["how the newest run went", new Map(), { status: "failed", startedAt: 0 }, / Failed, /],
  ["what there is none of", new Map(), null, /nightly report @daily , UTC Not yet /],
])("the list tells %s", (_, tasks, run, row) => {
  const given = { workflows: [workflowOf()], tasks, newest: () => run, onSwitch: () => undefined, askedId: undefined };
  expect(textOf(markup(WorkflowsTable, given))).toMatch(row);
});
