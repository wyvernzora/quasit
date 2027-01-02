import type { SaveRequest } from "@quasit/api/internal";

import { draft, live } from "../../saved/members.js";
import { isDraftShown, isLiveShown } from "../../saved/pending.js";
import { refreshWorkspace } from "../../saved/workspace.js";
import { endSave, failedPrecondition, inTurn, saveToDraft } from "../save.js";
import { type Session, unsavedSessions } from "../session.js";
import { writeFailure } from "../words.js";

import { dropEdits, isDrafted, type TaskChange, taskChange } from "./change.js";

/** What somebody wants to drop: the changes of one task. */
export interface Asked {
  readonly taskId: string;
}

/** What is asked before something is dropped, and what its yes sends: the versions that it shows and no others. */
export interface Question {
  readonly asked: Asked;
  readonly changes: readonly [TaskChange, ...TaskChange[]];
  readonly request: Pick<SaveRequest, "edits" | "versions">;
  /** Where something is typed that could not be saved, with the edit that was the last one then. */
  readonly typed: readonly { readonly session: Session; readonly generation: number }[];
}

export const dropAction = ({ taskId }: Asked) => "drop/" + taskId;

/**
 * Save what is typed of it, and make the question of what the draft then has. Answers `nothing` if it has no change of
 * it, and `unread` if that could not be found out.
 */
export async function questionOf(asked: Asked): Promise<Question | "nothing" | "unread"> {
  await Promise.all(unsavedSessions(asked.taskId).map(({ save }) => save()));
  await refreshWorkspace();
  const areShown = (await isDraftShown()) && (await isLiveShown());
  const drafted = draft.snapshot().value;
  const published = live.snapshot().value;
  if (!areShown || !drafted || !published) {
    return "unread";
  }
  const unsaved = unsavedSessions(asked.taskId);
  const change = taskChange(asked.taskId, drafted, published);
  if (!change || !isDrafted(change)) {
    return "nothing";
  }
  const typed = unsaved.map(session => ({ session, generation: session.snapshot().edits.mine.generation }));
  return { asked, changes: [change], request: dropEdits(change), typed };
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
