import type { PreparationCoordinator, TaskSelection } from "../../prepare/attempt/coordinator.js";
import type { TaskResult } from "../../prepare/attempt/decisions.js";
import type { CheckFailure } from "../result.js";

import { CheckUnavailable } from "./failure.js";

/** Why nothing is stored of what a version came to, or nothing if it has a product or a diagnostic. */
function failureOf(result: TaskResult): CheckFailure | undefined {
  switch (result.state) {
    case "prepared":
    case "refused":
      return undefined;
    case "unavailable":
      return result.reason === "abandoned" ? "exited" : result.reason;
    case "damaged":
      return "damaged_record";
    case "busy":
      return "busy";
    case "stale":
      // The claim of the preparation ran out, or the snapshot went, after which the runner looks.
      return "timeout";
  }
}

/**
 * Have every one of the tasks prepared. Answers false if there is no such snapshot. Rejects unless each has a stored
 * outcome by then, since a check takes a task without a product for one that its author has to correct.
 */
export async function prepareTasks(
  preparation: Pick<PreparationCoordinator, "prepare">,
  selection: TaskSelection,
): Promise<boolean> {
  const prepared = await preparation.prepare(selection);
  if (prepared.state === "stale") {
    return false;
  }
  const [failure] = prepared.members.flatMap(({ result }) => failureOf(result) ?? []);
  if (failure) {
    throw new CheckUnavailable("The tasks to check were not prepared", failure);
  }
  return true;
}
