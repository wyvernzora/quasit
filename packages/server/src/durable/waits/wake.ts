import type { PoolClient } from "pg";

import type { Queryable } from "../../store/queryable.js";
import { endWait, readWait, type RunWait, type WaitEnd } from "../../store/waits/store.js";
import { decide } from "../cancellation/transaction.js";
import { holdRun, wakingOf } from "../ending/decide.js";
import { runQueue } from "../library.js";

import { hasEnded, type MovingHost, moveRun } from "./move.js";

/** What came of a try to wake a run, with the row of its wait as it is then. Only `woken` changed anything. */
export type Woken =
  /** There is no such wait. */
  | { readonly state: "absent" }
  | {
      /**
       * `ended`: it had an outcome, or its run had ended. `requested`: a request to cancel the run comes first. `away`:
       * the run does not lie where it waits, though the wait is open. `undecided`: it does not end yet.
       */
      readonly state: "ended" | "requested" | "away" | "undecided" | "woken";
      readonly wait: RunWait;
    };

export interface WakingCall {
  readonly waitId: string;
  /** How the wait ends now, if it does. It is asked while the run is held, so a clock is to be read only in it. */
  readonly endOf: (wait: RunWait) => WaitEnd | undefined | Promise<WaitEnd | undefined>;
  readonly signal: AbortSignal;
}

/**
 * End the wait and put its run back on the queue, both or neither. The outcome is written once, and whoever comes later
 * is told of it. Fails with an `UnknownCommitError` if it is not known whether that was done, and is then to be called
 * again.
 */
export function wakeRun({ sessions, library }: MovingHost, { waitId, endOf, signal }: WakingCall): Promise<Woken> {
  let given: WaitEnd | undefined;
  const work = async (session: PoolClient): Promise<Woken> => {
    const held = await holdWait(session, waitId);
    if (!held) {
      return { state: "absent" };
    }
    const { wait, waking } = held;
    if (waking === "ended") {
      // The try before this one wrote it, and its answer was lost.
      return { state: given && isEndedBy(wait, given) ? "woken" : "ended", wait };
    }
    if (waking !== "wake") {
      return { state: waking, wait };
    }
    given = await endOf(wait);
    return given
      ? { state: "woken", wait: await endHeld(session, library, wait, given) }
      : { state: "undecided", wait };
  };
  return decide(sessions, { signal, work });
}

/** Lock the run of the wait, then read the wait again, which may have ended meanwhile, and what may come of it. */
async function holdWait(session: Queryable, waitId: string) {
  const asked = await readWait(session, waitId);
  const run = asked && (await holdRun(session, asked.runId));
  const wait = asked && (await readWait(session, waitId));
  if (!wait) {
    return undefined;
  }
  if (wait.runId !== asked.runId) {
    // Another run than the one that is held would be moved.
    throw new Error("The wait was given to another run");
  }
  if (hasEnded(wait)) {
    return { wait, waking: "ended" as const };
  }
  return { wait, waking: run ? wakingOf(run) : ("away" as const) };
}

async function endHeld(session: PoolClient, library: MovingHost["library"], wait: RunWait, end: WaitEnd) {
  const ended = await endWait(session, wait.id, end);
  if (!ended) {
    throw new Error("The wait was ended by something that does not hold its run");
  }
  await moveRun(library, session, wait.runId, runQueue);
  return ended;
}

/** Whether it is this very end. Each answer is sealed to another text, and any other end has only its time. */
const isEndedBy = ({ outcome, endedAt, answer }: RunWait, end: WaitEnd) =>
  outcome === end.outcome && endedAt === end.endedAt && answer === (end.answered?.answer ?? null);
