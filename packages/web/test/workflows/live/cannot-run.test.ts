import { expect, onTestFinished, test, vi } from "vitest";

import type { SavedWorkflowState } from "@quasit/api/internal";

import { markup, textOf } from "../../support/markup.js";
import { connectionOf, openedSettings, workflowOf } from "../../support/settings-api.js";

/** What the row and the page of a workflow say of why it cannot run, as the server answers once. */
async function shown(enabled: boolean, blockers: SavedWorkflowState["blockers"], activationId = "a1") {
  const workflow = workflowOf({ enabled });
  const answers = [Response.json({ activationId, workflows: [{ workflowId: "w1", blockers, omitted: 0 }] })];
  await openedSettings({ workflows: [workflow], connections: [connectionOf()] }, undefined, {
    "/v2/workflows/state": () => answers.shift() ?? Response.json({ error: "internal" }, { status: 500 }),
  });
  const { workflowStates } = await import("../../../src/notifications/workflow-states.js");
  const { CannotRun, CannotRunNote } = await import("../../../src/workflows/live/cannot-run.js");
  onTestFinished(workflowStates.subscribe(() => undefined));
  await vi.waitFor(() => {
    expect(workflowStates.snapshot().value).toBeDefined();
  });
  const told = () => ({
    row: textOf(markup(CannotRun, { workflow })).trim(),
    page: markup(CannotRunNote, { workflow }),
  });
  return { ...told(), told, workflowStates };
}

const unset = { code: "missing_secret", kind: "connection", id: "mail" } as const;
const misfit = { code: "input_refused", kind: "workflow", id: "w1" } as const;
const misfitOfTask = { ...misfit, kind: "task", id: "report" } as const;
const closed = { code: "closed", kind: "workflow", id: "w1" } as const;
const both = "The secret of mail is not set. Open mail The task does not take this input. Open Configuration";

test.each([
  [
    "on",
    true,
    [closed, unset, misfit, misfitOfTask],
    "Cannot run. The secret of mail is not set.",
    "Cannot run " + both,
  ],
  ["switched off", false, [unset, misfit], "", "Cannot be switched on " + both],
  ["on and waits for what passes", true, [closed], "", ""],
] as const)(
  "the row of one that is %s has the first reason, and its page each once",
  async (_, isOn, given, row, page) => {
    const { row: inRow, page: onPage } = await shown(isOn, [...given]);
    expect([inRow, textOf(onPage).trim()]).toEqual([row, page]);
  },
);

test("each reason leads to where it is repaired", async () => {
  const { page } = await shown(true, [unset, misfit]);
  expect([...page.matchAll(/<a [^>]*href="([^"]*)"/g)].map(([, href]) => href)).toEqual([
    "#connections/mail",
    "#workflows/w1/config",
  ]);
});

test.each([
  ["dropped since another is live", "a0", ""],
  ["kept while the same is live", "a1", "Cannot run. The secret of mail is not set."],
])("once the server cannot be asked, what it told is %s", async (_, readOf, row) => {
  const { told, workflowStates } = await shown(true, [unset], readOf);
  await workflowStates.readAnew();
  expect(workflowStates.snapshot().error).toBeDefined();
  expect(told().row).toBe(row);
});
