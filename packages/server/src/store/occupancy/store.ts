import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { occupancyMoves } from "./moves.js";
import {
  type Execution,
  firstSegment,
  type OwnedExecution,
  refused,
  type Segment,
  validGenerations,
  validInstants,
} from "./segment.js";
import {
  closeSegment,
  findBlocker,
  findBlockers,
  isClosed,
  latestSegment,
  openSegment,
  readSegment,
} from "./statements.js";

export interface Settlement {
  /** When the execution's outcome was final. */
  readonly terminalAt: number;
  /** When all its work and cleanup had ended. */
  readonly settledAt: number;
}

export interface StartCheck {
  readonly overlap: boolean;
  readonly now: number;
  /** When the start was due, if a timer asks for it. */
  readonly dueAt?: number;
  /** The poll whose own run is to start, which alone does not block it. */
  readonly handingOffPollId?: string;
}

/**
 * What occupies each automation, by the ID it keeps when it is edited. Every call is made inside the caller's READ
 * COMMITTED transaction, on its one session, after it has locked the automation's guard row and then read the
 * database's clock: the guard comes before any row here. Nothing here begins or ends a transaction.
 *
 * A transition made again writes nothing, whatever instant it is given. It answers the segment as it was recorded,
 * which may have ended since, except `close` and `reopen`, which answer nothing. One that contradicts what is
 * recorded, or would end a segment before its start, is refused and writes nothing.
 *
 * Every transition of an execution names its generation, so that an owner from before the run returned to the queue
 * changes nothing of the generation that is open.
 */
export function postgresOccupancyStore(db: Queryable) {
  return {
    ...occupancyMoves(db),

    /**
     * The execution's open segment, or else its last one, or undefined if it never occupied the automation. It has the
     * generation to name in a transition. A caller that does not know whether its `open` or `handOff` was committed
     * asks this first, of the run or poll it was to start.
     */
    async latest(automationId: string, { kind, id }: Execution) {
      validText(automationId, id);
      return firstSegment(db, latestSegment, [automationId, kind, id]);
    },

    /**
     * Reserve a poll, or queue a run that no poll hands off. One that may have been opened before is asked for with
     * `latest` first, and only if that answers nothing is a `blocker` asked for.
     */
    async open(automationId: string, { kind, id }: Execution, at: number) {
      validText(automationId, id);
      validInstants(at);
      const values = [automationId, kind, id, kind === "poll" ? "poll" : "queued"];
      const segment =
        (await firstSegment(db, openSegment, [...values, at])) ??
        (await firstSegment(db, readSegment, [...values, 0, undefined]));
      if (!segment) {
        throw refused("Execution occupies another automation");
      }
      return segment;
    },

    /**
     * End what the execution occupies, at the later instant. One that is not proven to have settled stays open. An
     * owner of an older generation is refused while a later one is open.
     */
    async close(automationId: string, { kind, id, generation }: OwnedExecution, { terminalAt, settledAt }: Settlement) {
      validText(automationId, id);
      validGenerations(generation);
      validInstants(terminalAt, settledAt);
      const values = [automationId, kind, id];
      const endAt = Math.max(terminalAt, settledAt);
      const closed = await guarded(db.query(closeSegment, [...values, endAt, generation]));
      if (!closed.rowCount && !(await firstSegment(db, isClosed, [...values, generation]))) {
        throw refused("Occupancy cannot be closed as it is recorded");
      }
    },

    /**
     * A segment that forbids a start, since it covers now or the instant the start was due. A `running` one does so
     * only without overlap. The execution to start blocks itself once it is recorded, so who may have started it before
     * asks for its `latest` segment first, and for a blocker only if there is none.
     */
    async blocker(automationId: string, { overlap, now, dueAt, handingOffPollId }: StartCheck) {
      validText(automationId, ...(handingOffPollId === undefined ? [] : [handingOffPollId]));
      validInstants(now, dueAt ?? now);
      return firstSegment(db, findBlocker, [automationId, overlap, now, dueAt, handingOffPollId]);
    },
  };
}

/**
 * For each of these automations that has one, the segment that forbids a start now. It needs no lock, so that it may be
 * so no more once it is answered.
 */
export async function presentBlockers(
  db: Queryable,
  automations: readonly (Pick<StartCheck, "overlap"> & { readonly id: string })[],
): Promise<ReadonlyMap<string, Segment>> {
  const values = [automations.map(({ id }) => id), automations.map(({ overlap }) => overlap)];
  const { rows } = await guarded(db.query(findBlockers, values));
  return new Map((rows as Segment[]).map(segment => [segment.automationId, segment]));
}
