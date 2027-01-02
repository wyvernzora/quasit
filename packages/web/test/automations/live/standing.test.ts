import { expect, test } from "vitest";

import type { SavedAutomationState } from "@quasit/api/internal";

import { nextAtOf } from "../../../src/automations/live/standing.js";

const state: SavedAutomationState = {
  ...{ automationId: "w1", enabled: true, isReady: true, actionGeneration: "1", timerGeneration: "1" },
  ...{ blockers: [], omitted: 0, schedule: { next: [{ at: 100, suppressedBy: "passed" }, { at: 200 }, { at: 300 }] } },
};

test.each<[string, number, Partial<SavedAutomationState>, number | undefined]>([
  ["is ready", 50, {}, 200],
  ["was read before its next time", 200, {}, 300],
  ["has no time that starts anything", 300, {}, undefined],
  ["cannot run", 150, { isReady: false }, undefined],
  ["is switched off", 150, { enabled: false }, undefined],
])("the next time of an automation that %s", (_, now, given, at) => {
  expect(nextAtOf({ ...state, ...given }, now)).toBe(at);
});
