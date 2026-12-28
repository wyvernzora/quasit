import { expect, test } from "vitest";

import type { Workflow } from "../../../src/settings/document.js";
import { codeChip, codeFile, othersText } from "../../../src/task/code/implementation.js";

const task = { name: "helpdesk/triage/triage-ticket", driver: "typescript", description: "", tools: [] };
const placed = { ...task, path: "tasks/helpdesk/triage/triage-ticket" };
const mounted = { ...task, unlisted: "mounted" } as const;

test("a task's file is its task.ts, else its task.md, and a mounted task has none", () => {
  const files = { "tasks/helpdesk/triage/triage-ticket/task.md": "# Prompt", "tasks/other/task.ts": "x" };
  expect(codeFile(placed, files)).toEqual({ label: "triage-ticket/task.md", name: "task.md", text: "# Prompt" });
  const both = { ...files, "tasks/helpdesk/triage/triage-ticket/task.ts": "code" };
  expect(codeFile(placed, both)).toEqual({ label: "triage-ticket/task.ts", name: "task.ts", text: "code" });
  expect(codeFile(mounted, both)).toBeUndefined();
  expect(codeFile(placed, {})).toBeUndefined();
});

test("the chip names the commit short when there is one", () => {
  expect(codeChip("519115a54ea19bbbf24f15b7eeda25c4bd085ca6")).toBe("Published 519115a, read-only");
  expect(codeChip(undefined)).toBe("Read-only");
});

const workflow = (id: string, name: string, of = "helpdesk/triage/triage-ticket"): Workflow => ({
  id,
  name,
  task: of,
  trigger: { source: "schedule" },
  enabled: true,
});

test("the strip says which other workflows a change to the task reaches", () => {
  const one = workflow("1", "triage");
  expect(othersText([one, workflow("2", "digest", "reporting/digest")], one)).toEqual({
    text: "No other workflow starts triage-ticket.",
    shared: false,
  });
  expect(othersText([one, workflow("2", "triage-copy")], one)).toEqual({
    text: "Also started by triage-copy. A change to triage-ticket reaches it too.",
    shared: true,
  });
  expect(othersText([one, workflow("2", "a"), workflow("3", "b")], one).text).toBe(
    "Also started by a, b. A change to triage-ticket reaches them too.",
  );
});
