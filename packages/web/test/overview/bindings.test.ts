import { expect, test } from "vitest";

import { starts } from "../../src/overview/bindings.js";
import { taskRow } from "../../src/tasks/entries.js";
import { savedTask } from "../support/saved-draft.js";
import { settingsOf, automationOf } from "../support/settings-api.js";

const poll = { producer: { kind: "poll", taskId: "claim", everyMs: 60_000, settings: {} } } as const;
const polling = (automationId: string, taskId: string) => automationOf({ automationId, taskId, ...poll });
const startsOf = (taskId: string, ...automations: readonly ReturnType<typeof polling>[]) => {
  const { server } = settingsOf();
  const settings = settingsOf({ automations: [...automations], server: { ...server, failureTaskId: "notify" } });
  return starts(taskRow(savedTask({ taskId }), new Map(), settings));
};

test("what starts a task on its page are the facts of its row: pollers and the failure settings count too", () => {
  const sweep = polling("w1", "sweep");
  const route = polling("w2", "route");
  expect(startsOf("sweep", sweep, route)).toEqual([{ automation: sweep }]);
  expect(startsOf("claim", sweep, route)).toEqual([{ poller: sweep }, { poller: route }]);
  expect(startsOf("notify", sweep, route)).toEqual([{ told: true }]);
  expect(startsOf("idle", sweep, route)).toEqual([]);
});

test("an automation that starts the task and polls it too is drawn once, as one that polls it", () => {
  const both = polling("w1", "claim");
  expect(startsOf("claim", both)).toEqual([{ poller: both }]);
});
