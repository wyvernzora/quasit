import type { SavedTask } from "@quasit/api/internal";

import { commandOf } from "../saved/command.js";
import type { Store } from "../saved/store.js";

import { resolveConflict } from "./edits/reduce.js";
import { createSaver } from "./saver.js";
import { createEdits, type Heads, type SessionState, type TaskEdits } from "./task-edits.js";
import { changedKeys, type TaskValues, withKeys } from "./task-values.js";

/** The command that the saves of a task are sent as, for when nobody knows what came of one. */
export const saveCommandOf = (taskId: string) => commandOf("task/" + taskId);

/** The edits of one task, which outlive its page until they are saved. */
export interface Session extends Store<SessionState> {
  readonly taskId: string;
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
    ...{ ...store, taskId: task.taskId, save: saver.save },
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

/** The one session of a task, which opens over the task as it was read. */
export function sessionOf(task: SavedTask, heads: Heads): Session {
  const session = sessions.get(task.taskId) ?? createSession(task, heads);
  sessions.set(task.taskId, session);
  return session;
}
