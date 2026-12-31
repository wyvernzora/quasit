import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** The outside calls of a durable run that were opened and have no saved result, so that nobody knows if they were made. */
export interface UnansweredCalls {
  /** The number of the step that opened the first of them. */
  readonly position: number;
  /** The place of that call in its run. */
  readonly path: string;
  readonly count: number;
}

export interface RunInterruption extends UnansweredCalls {
  /** Epoch milliseconds of the database's clock. */
  readonly detectedAt: number;
}

const readInterruption = `SELECT detected_at AS "detectedAt", position, path, count
FROM quasit_run_interruption WHERE run_id = $1`;

const readInterruptions = `SELECT run_id AS "runId", detected_at AS "detectedAt", position, path, count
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
