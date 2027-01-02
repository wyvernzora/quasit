import { expect, test } from "vitest";

import { AutomationsTable } from "../../../src/automations/list/table.js";
import { markup, textOf } from "../../support/markup.js";
import { automationOf } from "../../support/settings-api.js";

test.each([
  ["what is not read yet", undefined, undefined, /nightly — @daily , UTC — /],
  ["how the newest run went", new Map(), { status: "failed", startedAt: 0 }, / Failed, /],
  ["what there is none of", new Map(), null, /nightly report @daily , UTC Not yet /],
])("the list tells %s", (_, tasks, run, row) => {
  const given = {
    automations: [automationOf()],
    tasks,
    newest: () => run,
    onSwitch: () => undefined,
    askedId: undefined,
  };
  expect(textOf(markup(AutomationsTable, given))).toMatch(row);
});
