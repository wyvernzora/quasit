import { expect, test } from "vitest";

import { usesOf } from "../../../src/draft/drop/uses.js";
import { savedTask } from "../../support/saved-draft.js";
import { settingsOf, automationOf } from "../../support/settings-api.js";

const task = (taskId: string, ...calls: readonly string[]) =>
  savedTask({ taskId, name: taskId, tools: calls.map(id => ({ alias: id, target: { kind: "task", id } })) });
const setOf = (...tasks: readonly ReturnType<typeof task>[]) => ({
  ...{ snapshotId: "", cases: [] },
  tasks: new Map(tasks.map(each => [each.taskId, each])),
});

const then = "The review then says what stands against publishing.";
const used = task("used", "used");
const drafted = setOf(used, task("both", "used"), task("fresh", "used"), task("past"));
const published = setOf(used, task("both", "used"), task("past", "used"));

test("what uses a task is named: its automations, its callers in either set, and the reports of failures", () => {
  const poll = { kind: "poll", taskId: "used", everyMs: 60_000, settings: {} } as const;
  const automations = [
    automationOf({ automationId: "w1", name: "nightly", taskId: "used", enabled: true }),
    automationOf({ automationId: "w3", name: "weekly", taskId: "used" }),
    automationOf({ automationId: "w2", name: "tickets", taskId: "other", producer: poll, enabled: true }),
  ];
  const settings = settingsOf({ automations, server: { ...settingsOf().server, failureTaskId: "used" } });
  expect(usesOf(used, { drafted, published, settings })).toEqual([
    ...["It is started by nightly, weekly (off).", "It is polled by tickets."],
    ...["It is called by both, fresh (in the draft), past (live).", "It is told about failures.", then],
  ]);
});

test("nothing is said of a task that nothing uses, unless the settings could not be read", () => {
  const given = { drafted, published, settings: settingsOf() };
  expect(usesOf(task("fresh"), given)).toEqual([]);
  expect(usesOf(task("fresh"), { ...given, settings: undefined })).toEqual([
    "The settings could not be read, so an automation may use it.",
    then,
  ]);
});
