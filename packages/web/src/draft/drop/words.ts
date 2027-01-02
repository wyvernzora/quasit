import { counted } from "../words.js";

import type { TaskChange } from "./change.js";
import type { Question } from "./question.js";

/** What a question is called, what it says, its button, and what is said once that is done. */
interface Words {
  readonly title: string;
  readonly body: string;
  readonly label: string;
  readonly done: string;
}

const withCases = ({ name, changedCases }: TaskChange) =>
  name + (changedCases.length > 0 ? " and its saved test cases" : "");

/** What is asked before the changes of one task are dropped: to put it back, to bring it back, or to have it go. */
function dropWords(change: TaskChange): Words {
  const { before, after, fields, changedCases } = change;
  const what = withCases(change);
  if (!before) {
    return {
      title: `Remove ${what}?`,
      body: "It was never published, so it is lost.",
      label: "Remove task" + (changedCases.length > 0 ? " and " + counted(changedCases.length, "case") : ""),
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

const dropAllWords = (changes: Question["changes"]): Words => ({
  title: "Drop the whole draft?",
  body:
    "All tasks go back to what is published. Names and sets stay as they are, since these are live already." +
    (changes.some(({ before }) => !before) ? " A new task was never published, so it is lost." : ""),
  label: "Drop changes of " + counted(changes.length, "task"),
  done: "Dropped the whole draft.",
});

export const wordsOf = ({ asked, changes }: Question): Words =>
  asked.taskId === undefined ? dropAllWords(changes) : dropWords(changes[0]);
