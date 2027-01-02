import { recordTransitions } from "../../runs/episodes/subject.js";
import type { Disposition, PollDecision } from "../../triggers/progress/outcome.js";
import { postgresOccupancyStore } from "../occupancy/store.js";
import type { Queryable } from "../queryable.js";
import { databaseNow } from "../saved/operations/live.js";

import { type Attempt, endAttempt } from "./attempt.js";
import { advanceCursor } from "./cursor.js";
import { encodeCursor } from "./encoded.js";
import { failureFactsOf, type LivePoll } from "./live.js";

/** A run that is started in the transaction that decides the poll. */
export interface StartedRun {
  readonly runId: string;
  readonly enqueue: (session: Queryable) => Promise<unknown>;
}

type Final = PollDecision & { readonly disposition: Disposition };

const reasonOf = ({ sourceFailure, targetRefusal }: PollDecision) =>
  [sourceFailure, targetRefusal].find(transition => transition.kind === "enter")?.error;

/** No earlier than the reservation, so that a clock that was set back does not keep the poll from its end. */
export const instantAfter = async (session: Queryable, { reservedAt }: Attempt) =>
  Math.max(await databaseNow(session), reservedAt);

/** Let another poll or run have the automation. Made again, it changes nothing. */
export async function release(session: Queryable, { id, automationId }: Attempt, at: number) {
  const instants = { terminalAt: at, settledAt: at };
  await postgresOccupancyStore(session).close(automationId, { kind: "poll", id, generation: 0 }, instants);
}

async function start(session: Queryable, { id, automationId }: Attempt, { runId, enqueue }: StartedRun, at: number) {
  await enqueue(session);
  await postgresOccupancyStore(session).handOff(automationId, { pollId: id, runId }, at);
  return runId;
}

/** What a decision is stored with. */
interface Applying {
  readonly at: number;
  readonly run?: StartedRun;
  /** What the automation comes to now. A poll that failed or whose target was refused was decided by it. */
  readonly live?: LivePoll | undefined;
}

/** Store all that is decided of an undecided poll. Whatever fails has to roll all of it back. */
export async function applyDecision(
  session: Queryable,
  attempt: Attempt,
  decision: Final,
  { at, run, live }: Applying,
) {
  const { disposition, cursor, pollTime, target, occupancy } = decision;
  if (pollTime.kind === "record") {
    const returned = cursor.kind === "replace" ? encodeCursor(cursor.cursor) : undefined;
    await advanceCursor(session, attempt, pollTime.at, returned);
  }
  await recordTransitions(session, attempt.automationId, decision, live && failureFactsOf(live));
  const isStarted = target === "start" && run !== undefined;
  const runId = isStarted ? await start(session, attempt, run, at) : undefined;
  if (!isStarted && occupancy === "release") {
    await release(session, attempt, at);
  }
  return endAttempt(session, attempt.id, { disposition, reason: reasonOf(decision), runId, at });
}
