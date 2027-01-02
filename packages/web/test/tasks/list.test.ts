import { expect, test } from "vitest";

import { TaskList } from "../../src/tasks/list.js";
import { markup, textOf } from "../support/markup.js";

test("a list that is narrowed to a set that is gone says so, also where no task and no set is left", () => {
  const text = (set?: string) =>
    textOf(markup(TaskList, { rows: [], marks: undefined, set, areAutomationsRead: true, isUsed: () => false }));
  expect(text("gone")).toContain("No such set");
  expect([text(), text("")]).toEqual(Array(2).fill(expect.stringContaining("The workspace has no tasks.")));
});
