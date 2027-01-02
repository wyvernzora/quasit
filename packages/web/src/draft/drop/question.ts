import type { SavedTask, SaveRequest } from "@quasit/api/internal";

import { draft, live, type Members, type NamedTask } from "../../saved/members.js";
import { isDraftShown, isLiveShown } from "../../saved/pending.js";
import { settings } from "../../saved/settings.js";
import { refreshWorkspace, workspace } from "../../saved/workspace.js";
import { byName } from "../../tasks/sets.js";
import { endSave, failedPrecondition, inTurn, saveToDraft } from "../save.js";
import { type Session, unsavedSessions } from "../session.js";
import { writeFailure } from "../words.js";

import {
  changedFields,
  deleteEdits,
  dropEdits,
  isDrafted,
  takeEdits,
  takenChange,
  type TaskChange,
  taskChange,
} from "./change.js";
import { usesOf } from "./uses.js";

/** An earlier version of a task, which takes the place of what the draft has. */
export interface Taken {
  readonly version: SavedTask;
  /** When it became live, in words. */
  readonly when: string;
  /** The version of the draft that it was compared with. */
  readonly seen: string;
}

/**
 * What somebody wants to go: the changes of one task, the task itself, what an earlier version replaces of it, or the
 * whole draft without a task.
 */
export interface Asked {
  readonly taskId?: string;
  readonly isDeletion?: boolean;
  readonly taken?: Taken;
}

/** What is asked before something is dropped, and what its yes sends: the versions that it shows and no others. */
export interface Question {
  readonly asked: Asked;
  readonly changes: readonly [TaskChange, ...TaskChange[]];
  /** What uses the task that goes, in sentences. */
  readonly uses: readonly string[];
  readonly request: Pick<SaveRequest, "edits" | "versions">;
  /** Where something is typed that could not be saved, with the edit that was the last one then. */
  readonly typed: readonly { readonly session: Session; readonly generation: number }[];
  /** Whether nothing is lost by it that is not published, so that it is done without a yes. */
  readonly isSafe?: boolean;
}

export const dropAction = ({ taskId }: Asked) => "drop/" + (taskId ?? "");

/** Whether one task goes with all that it has, and not only what the draft changes of it. */
export const takesTask = ({ taskId, isDeletion = false }: Asked, { before }: TaskChange) =>
  isDeletion || (taskId !== undefined && before === null);

/** The changes that the question is about, by name. */
function changesOf({ taskId, isDeletion = false }: Asked, drafted: Members, published: Members) {
  const ids = taskId === undefined ? new Set([...drafted.tasks.keys(), ...published.tasks.keys()]) : [taskId];
  return [...ids]
    .flatMap(id => taskChange(id, drafted, published) ?? [])
    .filter(change => (isDeletion ? change.after !== null : isDrafted(change)))
    .sort((one, other) => byName(one.name, other.name));
}

/** What puts everything back as it is live, if the draft and what is live are still the ones that were read. */
const dropAllEdits = (draftId: string, liveId: string): Question["request"] => ({
  versions: [],
  edits: [{ op: "discardDraft", draftId, liveId, confirm: true }],
});

function requestOf({ taskId, isDeletion }: Asked, first: TaskChange, { drafted, liveId }: Sets) {
  if (taskId === undefined) {
    return dropAllEdits(drafted.snapshotId, liveId);
  }
  return isDeletion ? deleteEdits(first) : dropEdits(first);
}

interface Sets {
  readonly drafted: Members;
  readonly published: Members;
  readonly liveId: string;
}

/** The draft and what is live as they are selected by now, or nothing if either could not be read. */
async function setsNow(): Promise<Sets | undefined> {
  await refreshWorkspace();
  const areRead = (await isDraftShown()) && (await isLiveShown());
  const now = workspace.snapshot().value;
  const drafted = draft.snapshot().value;
  const published = live.snapshot().value;
  if (!areRead || !now || !drafted || !published) {
    return undefined;
  }
  const { draftId, liveId } = now.heads;
  const areOfNow = drafted.snapshotId === draftId && published.snapshotId === now.liveSnapshotId;
  return areOfNow ? { drafted, published, liveId } : undefined;
}

/**
 * What uses a task by now. The settings are read for it, as an automation may have been added since the page read them.
 */
const usesNow = async (task: NamedTask, sets: Sets) =>
  usesOf(task, { ...sets, settings: (await settings.refresh()) ? settings.snapshot().value : undefined });

/** The question of a version that is taken, which is safe over what is published if that is what it was compared with. */
function takingOf(asked: Asked, { version, seen }: Taken, { drafted, published }: Sets, typed: Question["typed"]) {
  const now = drafted.tasks.get(version.taskId);
  const change = now && takenChange(now, version);
  if (!change || change.fields.length === 0) {
    return "nothing";
  }
  const ofLive = published.tasks.get(version.taskId);
  const isPublished = ofLive !== undefined && changedFields(ofLive, now).length === 0;
  const isSafe = isPublished && now.versionId === seen && typed.length === 0;
  return { asked, changes: [change] as const, uses: [], request: takeEdits(now, version), typed, isSafe };
}

/**
 * Save what is typed of it, and make the question of what the draft then has. Answers `nothing` if it has no change of
 * it, and `unread` if that could not be found out.
 */
export async function questionOf(asked: Asked): Promise<Question | "nothing" | "unread"> {
  await Promise.all(unsavedSessions(asked.taskId).map(({ save }) => save()));
  const now = await setsNow();
  if (!now) {
    return "unread";
  }
  const unsaved = unsavedSessions(asked.taskId);
  const typed = unsaved.map(session => ({ session, generation: session.snapshot().edits.mine.generation }));
  if (asked.taken) {
    return takingOf(asked, asked.taken, now, typed);
  }
  const [first, ...others] = changesOf(asked, now.drafted, now.published);
  if (!first) {
    return "nothing";
  }
  const going = takesTask(asked, first) ? first.after : null;
  const uses = going ? await usesNow(going, now) : [];
  return { asked, changes: [first, ...others], uses, request: requestOf(asked, first, now), typed };
}

const changedText = "It was changed meanwhile, so nothing was done. This is how it is now.";

/** Have what was typed go, but for what somebody typed after the question. */
function giveUp(typed: Question["typed"]) {
  for (const { session, generation } of typed) {
    if (session.snapshot().edits.mine.generation === generation) {
      session.keep("theirs");
    }
  }
}

/** One that is refused leaves what is typed as it is. Else that goes before another save can have its turn. */
async function send({ asked, request, typed }: Question) {
  // A save that ends later would bring back what was typed.
  await Promise.all(typed.map(({ session }) => endSave("task/" + session.task.taskId)));
  const settled = await saveToDraft(dropAction(asked), request);
  if (settled?.state === "completed") {
    giveUp(typed);
  }
  return settled;
}

/** Do what was asked, once no other save is on its way, or answer why it was not done. */
export async function carryOut(question: Question): Promise<string | undefined> {
  const settled = await inTurn(dropAction(question.asked), () => send(question));
  if (settled?.state === "completed") {
    // Until then the page shows what was dropped, and something could be typed over it.
    await isDraftShown();
    return undefined;
  }
  if (!settled) {
    return "It is not known whether this was done.";
  }
  return failedPrecondition(settled.error) === undefined ? writeFailure(settled.error) : changedText;
}
