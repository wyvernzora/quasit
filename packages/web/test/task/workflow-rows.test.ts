import { expect, test } from "vitest";

import { workflowsOf } from "../../src/task/workflow-rows.js";
import { workflowOf } from "../support/settings-api.js";

const polling = (taskId: string) => ({ producer: { kind: "poll", taskId, everyMs: 1_000 } }) as const;

test("the tab lists the workflows that start the task, off or polling it too, and none that only polls it", () => {
  const workflows = [
    workflowOf({ workflowId: "w0", name: "routes", taskId: "t1", enabled: true }),
    workflowOf({ workflowId: "w1", name: "other", taskId: "t2", ...polling("t1") }),
    workflowOf({ workflowId: "w2", name: "claims", taskId: "t1", ...polling("t3") }),
    workflowOf({ workflowId: "w3", name: "both", taskId: "t1", ...polling("t1") }),
  ];
  expect(workflowsOf("t1", workflows).map(({ workflowId }) => workflowId)).toEqual(["w3", "w2", "w0"]);
});
