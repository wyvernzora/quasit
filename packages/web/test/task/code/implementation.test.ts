import { expect, test } from "vitest";

import { codeFile } from "../../../src/task/code/implementation.js";

const path = "tasks/helpdesk/triage/triage-ticket";

test("a task's file is its task.ts, else its task.md", () => {
  const files = { "tasks/helpdesk/triage/triage-ticket/task.md": "# Prompt", "tasks/other/task.ts": "x" };
  expect(codeFile(path, files)).toEqual({ label: "triage-ticket/task.md", name: "task.md", text: "# Prompt" });
  const both = { ...files, "tasks/helpdesk/triage/triage-ticket/task.ts": "code" };
  expect(codeFile(path, both)).toEqual({ label: "triage-ticket/task.ts", name: "task.ts", text: "code" });
  expect(codeFile(path, {})).toBeUndefined();
});
