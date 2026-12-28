import type { Sent } from "./overlay.js";
import type { TestPlan } from "./test-panel.js";

/** The body of `POST /check`: the changes, or `{}` to check the workspace as it is. */
export const checkBody = (overlay: Sent | undefined) => (overlay ? { overlay } : {});

/**
 * The body of `POST /runs` for a test run of `task` by `plan`, with the changes when there are any. `test` is always
 * sent, so the run is a test run even with nothing live and no answers.
 */
export function runBody(task: string, plan: TestPlan, overlay: Sent | undefined) {
  const input: unknown = JSON.parse(plan.input);
  const answers: unknown = plan.answers.trim() ? JSON.parse(plan.answers) : {};
  const live = plan.live
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean);
  return { task, input, test: { live, answers }, ...(overlay && { overlay }) };
}
