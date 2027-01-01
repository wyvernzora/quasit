import type { SavedTask } from "@quasit/api/internal";

import { commandOf } from "../saved/command.js";
import type { Store } from "../saved/store.js";
import { workspace } from "../saved/workspace.js";

import { resolveConflict } from "./edits/reduce.js";
import { isDirty } from "./edits/state.js";
import { createSaver } from "./saver.js";
import { createEdits, type Heads, type SessionState, type TaskEdits } from "./task-edits.js";
import { changedKeys, type TaskValues, withKeys } from "./task-values.js";

/** Another history than any, for a page drawn before the workspace was read. */
const noHeads: Heads = {
  ...{ installationId: "", restoreEpoch: "0", draftId: "", liveId: "" },
  ...{ draftSeq: "0", codeSeq: "0", visibleSeq: "0" },
};

/** The command that the saves of a task are sent as, for when nobody knows what came of one. */
export const saveCommandOf = (taskId: string) => commandOf("task/" + taskId);

/** The edits of one task, which outlive its page until they are saved. */
export interface Session extends Store<SessionState> {
  /** The task as it was when the session opened. */
  readonly task: SavedTask;
  readonly edit: (changes: Partial<TaskValues>) => void;
  /** Have a field as it was before it was typed, be that on its way to the draft or not. */
  readonly takeBack: (key: keyof TaskValues) => void;
  /** Save what was typed until now, and answer whether it is saved once that is known or nobody knows it. */
  readonly save: () => Promise<boolean>;
  /** End a conflict: with the fields changed here over the task as it is now, or with the task as it is now. */
  readonly keep: (whose: "mine" | "theirs") => void;
}

function createSession(task: SavedTask, heads: Heads): Session {
  const saver = createSaver(task.taskId, () => edits);
  const edits: TaskEdits = createEdits(task, heads, saver);
  const { store, show, receive } = edits;
  return {
    ...{ ...store, task, save: saver.save },
    edit: changes => {
      if (receive({ type: "edited", changes })) {
        saver.startSoon();
      }
    },
    takeBack: key => {
      receive({ type: "edited", changes: { [key]: store.snapshot().edits.original.values[key] } });
    },
    keep: whose => {
      const { original, mine, current } = store.snapshot().edits;
      const merged = withKeys(current.values, mine.values, changedKeys(original.values, mine.values));
      show(resolveConflict(store.snapshot().edits, whose === "mine" ? merged : current.values));
      saver.start();
    },
  };
}

const sessions = new Map<string, Session>();

/** The one session of a task, which opens over the task as the page shows it. */
export function sessionOf(task: SavedTask, heads = workspace.snapshot().value?.heads ?? noHeads): Session {
  const session = sessions.get(task.taskId) ?? createSession(task, heads);
  sessions.set(task.taskId, session);
  return session;
}

/** The task of an address, by its ID or its name, while something typed into it is not saved. */
export const unsavedTask = (address: string) =>
  [...sessions.values()].find(
    ({ task, snapshot }) => [task.taskId, task.name].includes(address) && isDirty(snapshot().edits),
  )?.task;
