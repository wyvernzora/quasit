import { expect, test } from "vitest";

import { markup } from "../../support/markup.js";
import { unreadWorkspace } from "../../support/settings-api.js";

test("a list of workflows that could not be read tells it once", async () => {
  await unreadWorkspace();
  const { WorkflowList } = await import("../../../src/workflows/list/view.js");
  const html = markup(WorkflowList, { active: true });
  expect(html.match(/role="alert"/g)).toHaveLength(1);
});
