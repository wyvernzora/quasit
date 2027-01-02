import { expect, test } from "vitest";

import type { LiveSettings, PendingNotice, SavedAutomationState } from "@quasit/api/internal";

import { problemsOf } from "../../src/notifications/problems.js";
import { connectionOf, settingsOf, automationOf } from "../support/settings-api.js";

const names = new Map([
  ["mail", "mail"],
  ["report", "ops/report"],
  ["tickets", "ops/tickets"],
]);
const nameOf = (id: string) => names.get(id);

const polled = { producer: { kind: "poll" as const, taskId: "tickets", everyMs: 60_000, settings: {} } };
const sourceOf = (
  state: "bound" | "changed",
  disposition: "empty" | "failed" | "refused",
  reason?: string,
): Pick<SavedAutomationState, "source"> => ({
  source: { everyMs: 60_000, cursor: { state }, last: { pollId: "p1", disposition, ...(reason && { reason }) } },
});
const closed = { code: "closed", kind: "automation" as const, id: "w1" };
const unset = { code: "missing_secret", kind: "connection" as const, id: "mail" };
const unprepared = { code: "unprepared_task", kind: "task" as const, id: "report" };
const now = new Date(2026, 11, 27, 9).getTime();
const scheduled = { producer: { kind: "schedule" as const, cron: "@daily" } };
const slotOf = (hour: number, disposition: "admitted" | "refused", reason?: string) => {
  const slot = new Date(2026, 11, 27, hour).getTime();
  return { schedule: { next: [], last: { slot, decidedAt: slot + 5, disposition, ...(reason && { reason }) } } };
};
const refused = { code: "input_refused", kind: "task" as const, id: "report" };

const misfit = "What the run would be given does not fit the task, or is too large to be kept.";

/** What is shown of one automation, by what its settings and its state have. */
function shown(automation: Partial<LiveSettings["automations"][number]>, state: Partial<SavedAutomationState>) {
  const settings = settingsOf({ automations: [automationOf({ enabled: true, ...polled, ...automation })] });
  const { blockers = [] } = state;
  const counts = { enabled: true, actionGeneration: "1", timerGeneration: "1", omitted: 0 };
  const states = [{ automationId: "w1", isReady: blockers.length === 0, ...counts, blockers, ...state }];
  return problemsOf({ settings, states }, nameOf, now).map(({ subject, when, detail, open }) => [
    ...[subject, when === "Now" ? detail : when + ": " + detail, open?.href],
  ]);
}

test.each<[string, Parameters<typeof shown>, ...(readonly [string, string])[]]>([
  ["is switched off", [{ enabled: false }, { blockers: [unset], ...sourceOf("bound", "failed", "timeout") }]],
  ["is blocked by what passes by itself", [{}, { blockers: [closed] }]],
  ["asked its source with success", [{}, sourceOf("bound", "empty")]],
  [
    "needs a secret",
    [{}, { blockers: [closed, unset, unset, unprepared] }],
    ["The secret of mail is not set. ops/report cannot be run yet.", "#connections/mail"],
  ],
  [
    "needs more than is told",
    [{}, { blockers: [unset, { ...unprepared, id: "new" }], omitted: 2 }],
    ["The secret of mail is not set. A task cannot be run yet. 2 more things block it.", "#connections/mail"],
  ],
  [
    "has a task whose name was not read",
    [{}, { blockers: [{ ...unprepared, id: "new" }] }],
    ["A task cannot be run yet.", "#tasks/new"],
  ],
  ["has a broken task", [{}, { blockers: [unprepared] }], ["ops/report cannot be run yet.", "#tasks/report"]],
  [
    "gives its task a wrong input",
    [{}, { blockers: [refused] }],
    ["The task does not take this input.", "#automations/w1/config"],
  ],
  [
    "has a source that failed",
    [{}, sourceOf("bound", "failed", "timeout")],
    ["Its source failed the last time it was asked: timeout.", "#tasks/tickets"],
  ],
  [
    "has a source whose items its task refused",
    [{}, sourceOf("bound", "refused", "invalid")],
    ["No run could be started for what its source found. " + misfit, "#automations/w1/config"],
  ],
  ["has a source whose items are offered again", [{}, sourceOf("bound", "refused", "unavailable")]],
  [
    "did not run today for what it gives",
    [scheduled, slotOf(7, "refused", "invalid")],
    ["Today 07:00:00: The run of this time was not started. " + misfit, "#automations/w1/config"],
  ],
  [
    "did not run today for what was not there",
    [scheduled, slotOf(7, "refused", "unavailable")],
    [
      "Today 07:00:00: The run of this time was not started. Something that it needs was not there.",
      "#automations/w1/config",
    ],
  ],
  ["did not run yesterday", [scheduled, slotOf(-1, "refused", "invalid")]],
  ["ran today", [scheduled, slotOf(7, "admitted")]],
  ["did not run today and waits", [scheduled, { blockers: [closed], ...slotOf(7, "refused", "invalid") }]],
  [
    "has a source that waits for a choice",
    [{}, sourceOf("changed", "failed", "timeout")],
    ["Its source was changed, and is not asked until somebody chooses where it goes on.", "#automations/w1/config"],
  ],
])("an automation that %s", (_, given, ...problems) => {
  expect(shown(...given)).toEqual(problems.map(problem => ["nightly", ...problem]));
});

test("runs that are held are the first problem, which no page repairs", () => {
  const settings = settingsOf({ connections: [connectionOf()] });
  const held = problemsOf({ settings, runs: { state: "held", reason: "requested" } }, nameOf);
  const detail = "No run is carried out. The server was started with --hold. Start it without.";
  expect(held).toMatchObject([{ kind: "Problem: server", detail, when: "Now" }, { subject: "mail" }]);
  expect(held[0]?.open).toBeUndefined();
  expect(problemsOf({ settings, runs: { state: "running" } }, nameOf)).toMatchObject([{ subject: "mail" }]);
});

test("a connection without its secret is a problem, and one whose service was not asked is none", () => {
  const silent = connectionOf({ connectionId: "chat", name: "chat", auth: null });
  const settings = settingsOf({ connections: [connectionOf(), silent] });
  expect(problemsOf({ settings }, nameOf)).toMatchObject([
    { kind: "Problem: connection", subject: "mail", open: { text: "Open mail", href: "#connections/mail" } },
  ]);
});

test("failures that cannot be told are one problem, and one that waits for something to pass is none", () => {
  const notice = (subject: string, blockers?: string[]): PendingNotice => ({
    ...{ kind: "run", subject, episode: "e", occurredAt: 0, reason: "failed", ...(blockers && { blockers }) },
  });
  const told = (notices: PendingNotice[], failureTaskId: string | null = "report") => {
    const server = { ...settingsOf().server, failureTaskId };
    return problemsOf({ settings: settingsOf({ server }), notices: { notices } }, nameOf);
  };
  expect(told([notice("r1"), notice("r2", ["changed"])])).toEqual([]);
  const mismatch = "It does not take this notice of a failure.";
  expect(told([notice("r1", ["notice_mismatch"]), notice("r2", ["notice_mismatch"]), notice("r3")])).toMatchObject([
    { detail: "2 failures wait to be told. " + mismatch, open: { text: "Open ops/report", href: "#tasks/report" } },
  ]);
  expect(told([notice("r1", ["unprepared_task"])], null)[0]?.open).toBeUndefined();
  expect(told([notice("r1", ["changed", "missing_secret"])])).toMatchObject([
    { detail: "1 failure waits to be told. The secret of a connection is not set.", open: { href: "#connections" } },
  ]);
});
