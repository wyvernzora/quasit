import { expect, test } from "vitest";

import { automationsOf } from "../../src/task/automation-rows.js";
import { automationOf } from "../support/settings-api.js";

const polling = (taskId: string) => ({ producer: { kind: "poll", taskId, everyMs: 1_000 } }) as const;

test("the tab lists the automations that start the task, off or polling it too, and none that only polls it", () => {
  const automations = [
    automationOf({ automationId: "w0", name: "routes", taskId: "t1", enabled: true }),
    automationOf({ automationId: "w1", name: "other", taskId: "t2", ...polling("t1") }),
    automationOf({ automationId: "w2", name: "claims", taskId: "t1", ...polling("t3") }),
    automationOf({ automationId: "w3", name: "both", taskId: "t1", ...polling("t1") }),
  ];
  expect(automationsOf("t1", automations).map(({ automationId }) => automationId)).toEqual(["w3", "w2", "w0"]);
});
