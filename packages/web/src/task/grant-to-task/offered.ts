import { callersOf, reachedFrom } from "../../saved/links.js";
import type { Members } from "../../saved/members.js";
import { type Offered, othersThan, taskOffered } from "../grant-tool/offered.js";

/**
 * The tasks that a task can be granted to: every other. One that is granted it already does call it, and one that it
 * reaches cannot, since the server refuses a grant that leads back.
 */
export function offeredFrom(taskId: string, tasks: Members["tasks"]): Offered[] {
  const callers = new Set(callersOf(tasks, taskId));
  const reached = new Set(reachedFrom(tasks, taskId));
  return othersThan(taskId, tasks).map(each => {
    if (callers.has(each)) {
      return { ...taskOffered(each), off: "Already calls it" };
    }
    return { ...taskOffered(each), ...(reached.has(each) && { off: "Would call itself" as const }) };
  });
}
