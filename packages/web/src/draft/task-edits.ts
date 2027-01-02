import type { SavedTask, SavedWorkspace } from "@quasit/api/internal";

import { draft } from "../saved/members.js";
import { setPending } from "../saved/pending.js";
import { createStore } from "../saved/store.js";
import { workspace } from "../saved/workspace.js";

import { type EditEvent, reduceEdits, resolveConflict } from "./edits/reduce.js";
import { canAutosave, type Edits, isDirty, openEdits, type SavedDraft } from "./edits/state.js";
import { changedKeys, type TaskValues, unsendable, valuesOf } from "./task-values.js";

export type Heads = SavedWorkspace["heads"];

export interface SessionState {
  readonly edits: Edits<TaskValues>;
  /** Whether the draft has the task no more, so that nothing typed can be saved. */
  readonly isGone: boolean;
  /** Why what was typed is not saved, until it is sent again. */
  readonly refusal?: string | undefined;
}

export const savedOf = (values: TaskValues, versionId: string, heads: Heads): SavedDraft<TaskValues> => {
  const { installationId, restoreEpoch, visibleSeq } = heads;
  return { installationId, restoreEpoch, visibleSeq, versionId, values };
};

/** The heads and the tasks of the draft that is selected now, or nothing while it is not read. */
function draftNow() {
  const { value, error } = workspace.snapshot();
  const { snapshotId, tasks } = draft.snapshot().value ?? {};
  return value && error === undefined && tasks && snapshotId === value.heads.draftId
    ? { heads: value.heads, tasks }
    : undefined;
}

/** Whether the draft has the task no more, or as it was before while the draft is not read. */
function isGoneNow(taskId: string, before: boolean) {
  const now = draftNow();
  return now ? !now.tasks.has(taskId) : before;
}

/** Whether what was typed is on its way to the draft, or will be without anybody asking for it. */
export const isBeingSaved = ({ edits, isGone }: SessionState) =>
  edits.sent !== undefined || (!isGone && canAutosave(edits) && unsendable(edits.mine.values) === undefined);

/** The fields that were typed, and those that a save changed of which nobody knows what came. */
export const typedKeys = ({ original, mine, lost }: Edits<TaskValues>) => [
  ...new Set([
    ...changedKeys(original.values, mine.values),
    ...lost.flatMap(({ base, values }) => changedKeys(base.values, values)),
  ]),
];

/**
 * The same with nothing to send or to choose where there is nothing: each field that was typed is as the draft has it,
 * or the draft has all fields as they were, as under another name of the task. While nobody knows what came of a save,
 * the draft tells nothing until it changes, and whose change it then has is not guessed.
 */
function withoutSame(edits: Edits<TaskValues>): Edits<TaskValues> {
  const { original, mine, current, sent, lost } = edits;
  const isMoved = original.versionId !== current.versionId;
  if (sent || !isDirty(edits) || (lost.length > 0 && !isMoved)) {
    return edits;
  }
  const isOther = new Set(changedKeys(mine.values, current.values));
  if (!typedKeys(edits).some(key => isOther.has(key))) {
    return resolveConflict(edits, current.values);
  }
  return isMoved && lost.length === 0 && changedKeys(original.values, current.values).length === 0
    ? { ...edits, original: current, refused: undefined }
    : edits;
}

/** Tells whether something typed in `place` is not saved, which `save` saves. */
function pendingAt(place: string, save: () => Promise<unknown>) {
  let release: (() => void) | undefined;
  return (isTyped: boolean) => {
    if (isTyped) {
      release ??= setPending(place, save);
    } else {
      release?.();
      release = undefined;
    }
  };
}

/** Whatever is read next is newer than what the page opened with. */
const openedOver = (task: SavedTask, heads: Heads) =>
  openEdits(savedOf(valuesOf(task), task.versionId, { ...heads, visibleSeq: "0" }));

interface Saver {
  readonly save: () => Promise<unknown>;
  /** Told whenever the edits changed. */
  readonly notice: () => void;
}

/** What is typed and read of one task, and what there is to say of it. */
export function createEdits(task: SavedTask, heads: Heads, { save, notice }: Saver) {
  const tellPending = pendingAt("task/" + task.taskId, save);
  const { store, set } = createStore<SessionState>({ edits: openedOver(task, heads), isGone: false }, () => {
    const stops = [draft, workspace].map(({ subscribe }) => subscribe(follow));
    follow();
    return () => {
      stops.forEach(stop => {
        stop();
      });
    };
  });

  function show(edits: Edits<TaskValues>, refusal?: string) {
    const next = withoutSame(edits);
    const isGone = isGoneNow(task.taskId, store.snapshot().isGone);
    const isRefused = isDirty(next) && next.refused === edits.refused;
    set({ edits: next, isGone, refusal: isRefused ? refusal : undefined });
    tellPending(isDirty(next));
    notice();
  }

  /** Whether that changed anything. */
  function receive(event: EditEvent<TaskValues>, refusal = store.snapshot().refusal) {
    const { edits } = store.snapshot();
    const next = reduceEdits(edits, event);
    if (next !== edits) {
      show(next, refusal);
    }
    return next !== edits;
  }

  function follow() {
    const now = draftNow();
    const read = now?.tasks.get(task.taskId);
    if (now && read) {
      receive({ type: "read", read: savedOf(valuesOf(read), read.versionId, now.heads) });
    }
    const { edits, isGone, refusal } = store.snapshot();
    if (isGone !== isGoneNow(task.taskId, isGone)) {
      show(edits, refusal);
    }
  }
  return { store, show, receive };
}

export type TaskEdits = ReturnType<typeof createEdits>;
