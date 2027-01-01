import { expect, test } from "vitest";

import { problemRow } from "../../src/notifications/rows.js";
import type { Workflow } from "../../src/settings/document.js";

const workflows: Workflow[] = [
  { id: "w-1", name: "triage-new-tickets", task: "t", trigger: { source: "s" }, enabled: true },
  { id: "w/2", name: "constructor", task: "t", trigger: { source: "s" }, enabled: true },
];
const row = (path: string) => problemRow({ path, code: "c", message: "The server's words." }, 3, workflows);

test("a workflow's problem names the workflow at its index of the same answer and opens its Configuration", () => {
  expect(row("/settings/workflows/1/trigger/source")).toMatchObject({
    kind: "Problem: workflow",
    subject: "constructor",
    open: { text: "Open constructor", href: "#workflows/w%2F2/config" },
  });
  expect(row("/settings/workflows/0")).toMatchObject({ subject: "triage-new-tickets" });
});

test("a workflow index past the list, or no index, names no workflow and opens nothing", () => {
  for (const path of ["/settings/workflows/2/task", "/settings/workflows/x", "/settings/workflows/10"]) {
    const past = row(path);
    expect(past).toMatchObject({ kind: "Problem: workflow", subject: "—" });
    expect(past.open).toBeUndefined();
  }
});
