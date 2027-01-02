import { expect, onTestFinished, test, vi } from "vitest";

import type { SavedAutomationState } from "@quasit/api/internal";

import { markup, textOf } from "../../support/markup.js";
import { connectionOf, openedSettings, automationOf } from "../../support/settings-api.js";

/** What the row and the page of an automation say of why it cannot run, as the server answers once. */
async function shown(enabled: boolean, blockers: SavedAutomationState["blockers"], activationId = "a1") {
  const automation = automationOf({ enabled });
  const answers = [Response.json({ activationId, automations: [{ automationId: "w1", blockers, omitted: 0 }] })];
  await openedSettings({ automations: [automation], connections: [connectionOf()] }, undefined, {
    "/v2/automations/state": () => answers.shift() ?? Response.json({ error: "internal" }, { status: 500 }),
  });
  const { automationStates } = await import("../../../src/notifications/automation-states.js");
  const { CannotRun, CannotRunNote } = await import("../../../src/automations/live/cannot-run.js");
  onTestFinished(automationStates.subscribe(() => undefined));
  await vi.waitFor(() => {
    expect(automationStates.snapshot().value).toBeDefined();
  });
  const told = () => ({
    row: textOf(markup(CannotRun, { automation })).trim(),
    page: markup(CannotRunNote, { automation }),
  });
  return { ...told(), told, automationStates };
}

const unset = { code: "missing_secret", kind: "connection", id: "mail" } as const;
const misfit = { code: "input_refused", kind: "automation", id: "w1" } as const;
const misfitOfTask = { ...misfit, kind: "task", id: "report" } as const;
const closed = { code: "closed", kind: "automation", id: "w1" } as const;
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
    "#automations/w1/config",
  ]);
});

test.each([
  ["dropped since another is live", "a0", ""],
  ["kept while the same is live", "a1", "Cannot run. The secret of mail is not set."],
])("once the server cannot be asked, what it told is %s", async (_, readOf, row) => {
  const { told, automationStates } = await shown(true, [unset], readOf);
  await automationStates.readAnew();
  expect(automationStates.snapshot().error).toBeDefined();
  expect(told().row).toBe(row);
});
