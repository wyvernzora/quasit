import type { FailedPrecondition } from "@quasit/api/internal";

import { ApiError } from "../api/client.js";
import { commandOf, saveEdits } from "../saved/command.js";

type Saved = Awaited<ReturnType<typeof saveEdits>>;

/** Which of the things that a save rests on was another one, if it was refused for that. */
export const failedPrecondition = (error: unknown): string | undefined =>
  error instanceof ApiError ? (error.details.failed as FailedPrecondition | undefined)?.precondition : undefined;

/** Whether a save was refused as what it edits, names or leads to is not as its author saw it. */
export const isOutrun = (error: unknown) =>
  ["version", "absentName", "absentSetName", "unchanged"].includes(failedPrecondition(error) ?? "");

/** Answers once `work` has ended, or once nobody knows what came of the command that it sends as `action`. */
export async function endedOrUnknown(action: string, work: Promise<unknown>) {
  const { state, subscribe } = commandOf(action);
  const unknown = Promise.withResolvers<undefined>();
  const stop = subscribe(() => {
    if (state() === "unknown") {
      unknown.resolve(undefined);
    }
  });
  await Promise.race([work.catch(() => undefined), unknown.promise]);
  stop();
}

let lastTurn = Promise.resolve();
/** The last save of each action that had its turn, also once it has ended. */
const begun = new Map<string, Promise<unknown>>();

/**
 * One save after the other, each made up when its turn comes. One that nobody knows the outcome of does not hold up the
 * next.
 */
export function inTurn<Result>(action: string, save: () => Promise<Result>): Promise<Result> {
  const before = lastTurn;
  const turn = before.then(() => {
    const begins = save();
    begun.set(action, begins);
    return begins;
  });
  lastTurn = before.then(() => endedOrUnknown(action, turn));
  return turn;
}

/**
 * Answers once the save of `action` that had its turn has ended, also where it is being sent again. One of which nobody
 * knows what came is given up.
 */
export async function endSave(action: string) {
  const command = commandOf(action);
  const giveUpUnknown = () => {
    if (command.state() === "unknown") {
      command.giveUp();
    }
  };
  const stop = command.subscribe(giveUpUnknown);
  giveUpUnknown();
  await begun.get(action)?.catch(() => undefined);
  stop();
}

/**
 * Save to the draft. A save that is refused since something was published meanwhile is sent once more, with the new
 * heads: a publication leaves the draft as it is.
 */
export async function saveToDraft(...save: Parameters<typeof saveEdits>): Promise<Saved> {
  const saved = await saveEdits(...save);
  const isBehind = saved?.state === "refused" && failedPrecondition(saved.error) === "codeSeq";
  return isBehind ? saveEdits(...save) : saved;
}
