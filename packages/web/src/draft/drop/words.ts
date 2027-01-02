import { counted } from "../words.js";

import type { TaskChange } from "./change.js";
import type { Question, Taken } from "./question.js";

/** What a question is called, what it says, its button, and what is said once that is done. */
interface Words {
  readonly title: string;
  readonly body: string;
  readonly label: string;
  readonly done: string;
}

const withCases = (name: string, { length }: readonly unknown[]) =>
  name + (length > 0 ? " and its saved test cases" : "");

/** The label of a button that takes a task away with its cases. */
const goes = (what: string, { length }: readonly unknown[]) =>
  what + (length > 0 ? " and " + counted(length, "case") : "");

/** What is asked before the changes of one task are dropped: to put it back, to bring it back, or to have it go. */
function dropWords(change: TaskChange): Words {
  const { name, before, after, fields, changedCases } = change;
  const what = withCases(name, changedCases);
  if (!before) {
    return {
      title: `Remove ${what}?`,
      body: "It was never published, so it is lost.",
      label: goes("Remove task", changedCases),
      done: `Removed ${what} from the draft.`,
    };
  }
  if (!after) {
    return {
      title: `Bring back ${what}?`,
      body: "It comes back as it is published.",
      label: "Bring back",
      done: `Brought back ${what}.`,
    };
  }
  return {
    title: `Drop the changes of ${what}?`,
    body: "It goes back to what is published.",
    label: "Drop " + counted(fields.length + changedCases.length, "change"),
    done: `Dropped the changes of ${what}.`,
  };
}

function deleteWords({ name, before, draftCases }: TaskChange): Words {
  const what = withCases(name, draftCases);
  const fate = before
    ? "It goes from the draft now, and from what runs with the next publication."
    : "It was never published, so it is lost.";
  return {
    title: `Delete ${what}?`,
    body: fate + " Runs that are over stay to be read.",
    label: goes("Delete task", draftCases),
    done: `Deleted ${what} from the draft.`,
  };
}

const dropAllWords = (changes: Question["changes"]): Words => ({
  title: "Drop the whole draft?",
  body:
    "All tasks go back to what is published. Names and sets stay as they are, since these are live already." +
    (changes.some(({ before }) => !before) ? " A new task was never published, so it is lost." : ""),
  label: "Drop changes of " + counted(changes.length, "task"),
  done: "Dropped the whole draft.",
});

/** What taking an earlier version into the draft leaves as it is. */
export const takenNote = "Nothing runs differently until you publish. The name and the set stay as they are.";

const takeWords = ({ when }: Taken): Words => ({
  title: `Take the version of ${when} into the draft?`,
  body: "It replaces what the draft has now. " + takenNote,
  label: "Take into the draft",
  done: `Took the version of ${when} into the draft. Nothing runs differently until you publish.`,
});

export function wordsOf({ asked, changes }: Question): Words {
  if (asked.taken) {
    return takeWords(asked.taken);
  }
  if (asked.taskId === undefined) {
    return dropAllWords(changes);
  }
  return asked.isDeletion ? deleteWords(changes[0]) : dropWords(changes[0]);
}
