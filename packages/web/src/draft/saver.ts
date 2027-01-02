import type { SavedTask } from "@quasit/api/internal";

import { commandOf } from "../saved/command.js";
import { draft } from "../saved/members.js";

import { reduceEdits, sameHistory } from "./edits/reduce.js";
import { canSubmit, type Edits, type Submission } from "./edits/state.js";
import { endedOrUnknown, inTurn, isOutrun, saveToDraft } from "./save.js";
import { isBeingSaved, savedOf, type TaskEdits, typedKeys } from "./task-edits.js";
import { chosenBy, linkedAnew, taskEdit, type TaskValues, unsendable } from "./task-values.js";
import { writeFailure } from "./words.js";

/** How long nothing is typed before it is saved. */
const pauseMs = 1_000;

const outrunText = "What this rests on was changed elsewhere, so it was not saved.";
const unknownText = "It is not known whether the last change was saved.";

/** What the draft has now, which a task that was granted here may be renamed in since. */
const tasksNow = () => draft.snapshot().value?.tasks ?? new Map<string, SavedTask>();

/** What was typed, with the tasks granted in it under the names that they have now. */
function withNamesNow(edits: Edits<TaskValues>): Edits<TaskValues> {
  const { original, mine } = edits;
  const tools = linkedAnew(original.values.tools, mine.values.tools, tasksNow());
  return { ...edits, mine: { ...mine, values: { ...mine.values, tools } } };
}

type Settled = Awaited<ReturnType<typeof saveToDraft>>;

/** Take in what came of a save. Where the draft was not read since a restore, its answer does not tell what it has. */
function takeIn({ store, receive }: TaskEdits, taskId: string, sent: Submission<TaskValues>, settled: Settled) {
  if (settled?.state === "refused") {
    receive({ type: "refused" }, isOutrun(settled.error) ? outrunText : writeFailure(settled.error));
  } else if (settled && sameHistory(settled.answer.heads, store.snapshot().edits.current)) {
    const { heads, result } = settled.answer;
    const versionId = result.tasks.find(each => each.taskId === taskId)?.versionId ?? sent.base.versionId;
    receive({ type: "saved", generation: sent.generation, accepted: savedOf(sent.values, versionId, heads) });
  } else {
    receive({ type: "unknown" }, unknownText);
  }
}

/** Send what was typed, and take in what came of it. */
async function send(taskId: string, edits: TaskEdits) {
  const { store, show } = edits;
  const submitted = reduceEdits(withNamesNow(store.snapshot().edits), { type: "submitted" });
  const { sent } = submitted;
  // Something else may have been typed or read before its turn came.
  if (!sent || store.snapshot().isGone || unsendable(sent.values) !== undefined) {
    return;
  }
  // A field typed back is sent too while a lost save may have changed it, so that the server tells which it was.
  const changed = typedKeys(submitted);
  show(submitted);
  const { base, values } = sent;
  const settled = await saveToDraft("task/" + taskId, {
    edits: [taskEdit(taskId, sent, changed)],
    versions: [{ taskId, versionId: base.versionId }],
    ...chosenBy(base.values.tools, values.tools, tasksNow()),
  });
  takeIn(edits, taskId, sent, settled);
}

/** Calls `work` once nobody asked for it during a pause. */
function createPause(work: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const begin = () => {
    end();
    timer = setTimeout(work, pauseMs);
  };
  return { begin, end, isOn: () => timer !== undefined };
}

/** Answers once no save is on its way, or once nobody knows what came of one. */
async function ended(action: string, ongoing: () => Promise<void> | undefined) {
  for (let save = ongoing(); save && commandOf(action).state() !== "unknown"; save = ongoing()) {
    await endedOrUnknown(action, save);
  }
}

/** What saves the edits once the typing pauses, one save at a time. */
export function createSaver(taskId: string, edits: () => TaskEdits) {
  const action = "task/" + taskId;
  const pause = createPause(start);
  let ongoing: Promise<void> | undefined;

  /** Save what was typed unless a save is on its way, and after it what was typed meanwhile. */
  function start() {
    pause.end();
    const { store, show } = edits();
    const { edits: typed, isGone } = store.snapshot();
    if (ongoing || isGone || !canSubmit(typed)) {
      return;
    }
    const problem = unsendable(typed.mine.values);
    if (problem !== undefined) {
      show(typed, problem);
      return;
    }
    ongoing = inTurn(action, () => send(taskId, edits())).finally(() => {
      ongoing = undefined;
      if (!pause.isOn() && isBeingSaved(store.snapshot())) {
        start();
      }
    });
  }
  /** What becomes ready to be saved by what was read, and not by typing, is saved too. */
  const notice = () => {
    if (!pause.isOn() && !ongoing && isBeingSaved(edits().store.snapshot())) {
      pause.begin();
    }
  };
  const save = async () => {
    const { generation } = edits().store.snapshot().edits.mine;
    await ended(action, () => ongoing);
    start();
    await ended(action, () => ongoing);
    return edits().store.snapshot().edits.settled >= generation;
  };
  return { start, startSoon: pause.begin, notice, save };
}
