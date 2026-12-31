import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** Why a durable run that was found unfinished does not go on. Only the first that applies is given. */
export const interruptionReasons = [
  /** An outside call was opened and has no saved result, so that nobody knows if it was made. */
  "unanswered_call",
  /** A call was refused because its caller's time was over. */
  "time_refusal",
  /** A call or a task ended because its time was over. */
  "timeout",
  /** A call or a task ended as cancelled. */
  "cancellation",
  /** None of these, and nothing says where the run stopped. */
  "ambiguous_stop",
] as const;

export type InterruptionReason = (typeof interruptionReasons)[number];

export interface FoundInterruption {
  readonly reason: InterruptionReason;
  /** The number of the first saved step that shows the reason. The discovery has 0. */
  readonly position: number;
  /** The place in the run of that step's call. */
  readonly path: string;
  /** How many saved steps show the reason. */
  readonly count: number;
}

export interface RunInterruption extends FoundInterruption {
  /** Epoch milliseconds of the database's clock. */
  readonly detectedAt: number;
}

const readInterruption = `SELECT detected_at AS "detectedAt", reason, position, path, count
FROM quasit_run_interruption WHERE run_id = $1`;

const readInterruptions = `SELECT run_id AS "runId", detected_at AS "detectedAt", reason, position, path, count
FROM quasit_run_interruption WHERE run_id = ANY($1)`;

/** Only reads. The execution that owns the run writes its mark, in a statement that also reads the durable library's table. */
export function postgresInterruptionStore(db: Queryable) {
  return {
    /** Why the run was interrupted, or undefined if it was not. */
    async read(runId: string) {
      validText(runId);
      const { rows } = await guarded(db.query(readInterruption, [runId]));
      return rows[0] as RunInterruption | undefined;
    },
    /** The marks of those of the runs that were interrupted, by run ID, in one statement. */
    async readMany(runIds: readonly string[]): Promise<ReadonlyMap<string, RunInterruption>> {
      // One by one, since a call takes only so many arguments.
      runIds.forEach(runId => {
        validText(runId);
      });
      if (runIds.length === 0) {
        return new Map();
      }
      const { rows } = await guarded(db.query(readInterruptions, [runIds]));
      const marks = rows as ({ readonly runId: string } & RunInterruption)[];
      return new Map(marks.map(({ runId, ...mark }) => [runId, mark]));
    },
  };
}
