import { isOutrun } from "../../draft/save.js";
import { writeFailure } from "../../draft/words.js";
import { setOf, setText, shortName } from "../sets.js";

/** The ID of the task last created whose page has not shown it yet. */
let waiting: string | undefined;

/** Remember that a task was created, for its page to say so once it shows it. */
export function created(taskId: string) {
  waiting = taskId;
}

/** Whether a task was created and not shown yet, asked by the page that now shows it. */
export function takeCreated(taskId: string) {
  if (waiting !== taskId) {
    return false;
  }
  waiting = undefined;
  return true;
}

export const createdText = (task: string) =>
  "Created " + shortName(task) + " in " + setText(setOf(task)) + ", in the draft. Published is unchanged.";

/** Why `task` is not in the draft, which the page does not send again. */
export const refusedCreation = (task: string, error: unknown) =>
  isOutrun(error) ? "The draft was changed elsewhere, and the task " + task + " was not created." : writeFailure(error);
