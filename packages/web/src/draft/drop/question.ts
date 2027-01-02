import type { SaveRequest } from "@quasit/api/internal";

import { draft, live, type Members } from "../../saved/members.js";
import { isDraftShown, isLiveShown } from "../../saved/pending.js";
import { refreshWorkspace, workspace } from "../../saved/workspace.js";
import { byName } from "../../tasks/sets.js";
import { endSave, failedPrecondition, inTurn, saveToDraft } from "../save.js";
import { type Session, unsavedSessions } from "../session.js";
import { writeFailure } from "../words.js";

import { dropEdits, isDrafted, type TaskChange, taskChange } from "./change.js";

/** What somebody wants to drop: the changes of one task, or the whole draft without one. */
export interface Asked {
  readonly taskId?: string;
}

/** What is asked before something is dropped, and what its yes sends: the versions that it shows and no others. */
export interface Question {
  readonly asked: Asked;
  readonly changes: readonly [TaskChange, ...TaskChange[]];
  readonly request: Pick<SaveRequest, "edits" | "versions">;
  /** Where something is typed that could not be saved, with the edit that was the last one then. */
  readonly typed: readonly { readonly session: Session; readonly generation: number }[];
}

export const dropAction = ({ taskId }: Asked) => "drop/" + (taskId ?? "");

/** The changes that the question is about, by name. */
function changesOf({ taskId }: Asked, drafted: Members, published: Members) {
  const ids = taskId === undefined ? new Set([...drafted.tasks.keys(), ...published.tasks.keys()]) : [taskId];
  return [...ids]
    .flatMap(id => taskChange(id, drafted, published) ?? [])
    .filter(isDrafted)
    .sort((one, other) => byName(one.name, other.name));
}

/** What puts everything back as it is live, if the draft and what is live are still the ones that were read. */
const dropAllEdits = (draftId: string, liveId: string): Question["request"] => ({
  versions: [],
  edits: [{ op: "discardDraft", draftId, liveId, confirm: true }],
});

/** The draft and what is live as they are selected by now, or nothing if either could not be read. */
async function setsNow() {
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
  const [first, ...others] = changesOf(asked, now.drafted, now.published);
  if (!first) {
    return "nothing";
  }
  const request = asked.taskId === undefined ? dropAllEdits(now.drafted.snapshotId, now.liveId) : dropEdits(first);
  const typed = unsaved.map(session => ({ session, generation: session.snapshot().edits.mine.generation }));
  return { asked, changes: [first, ...others], request, typed };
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
