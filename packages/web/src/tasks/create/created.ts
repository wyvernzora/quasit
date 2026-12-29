import { isConflict } from "../../draft/server.js";
import { writeFailure } from "../../draft/words.js";
import { setOf, shortName } from "../sets.js";

/** The task last created whose page has not shown it yet. */
let waiting: string | undefined;

/** Remember that `task` was created, for its page to say so once it shows it. */
export function created(task: string) {
  waiting = task;
}

/** Whether `task` was created and not shown yet, asked by the page that now shows it. */
export function takeCreated(task: string) {
  if (waiting !== task) {
    return false;
  }
  waiting = undefined;
  return true;
}

export function createdText(task: string) {
  const set = setOf(task);
  return (
    "Created " +
    shortName(task) +
    (set === "" ? " in the draft" : " in " + set + ", in the draft") +
    ". Published is unchanged."
  );
}

/** Why `task` is not in the draft, which the page does not send again. */
export const refusedCreation = (task: string, error: unknown) =>
  isConflict(error)
    ? "The draft was changed elsewhere, and the task " + shortName(task) + " was not created."
    : writeFailure(error);
