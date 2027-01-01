import type { Queryable } from "../../../store/queryable.js";
import type { StoredOperation } from "../../library.js";
import { metadataOfRuns } from "../../records.js";

/** The run that is asked for, which is not there if it is of another epoch than the one that is named. */
export interface AskedRun {
  readonly id: string;
  readonly epoch?: string | undefined;
}

/** What is read of a run's saved steps at most. Both are positive integers. */
export interface StoredBounds {
  readonly rows: number;
  /** The bytes of all that is fetched of the steps together, as it is stored, but for their numbers. */
  readonly encodedBytes: number;
}

/** A step without the ID of its run. */
export type StoredStep = Omit<StoredOperation, "workflow_uuid">;

export interface StoredSteps {
  /** The status as the library has it, or the beginning of a text that is none of its own. */
  readonly status: string;
  /** In the order of their numbers, without one that the run skipped or has not saved yet. */
  readonly rows: readonly StoredStep[];
  /** Whether others follow that are beyond the bounds. */
  readonly isCut: boolean;
}

/** The library has no such run, or it is of another application, workflow or epoch. */
export interface Unfit {
  readonly failure: "missing_status" | "wrong_scope";
}

// The one place that reads what these two tables of the library hold. Its own listing of steps bounds only their
// number, and reads the status on another session.
const readRun = `SELECT workflow_uuid AS id, left(status, 64) AS status, name, application_name AS application,
  application_version AS epoch
FROM dbos.workflow_status WHERE workflow_uuid = $1`;

const columns = ["function_name", "output", "error", "serialization", "child_workflow_id", "application_name"];
const length = columns.map(column => `coalesce(octet_length(${column}), 0)::bigint`).join(" + ");
const within = ["function_id", ...columns].map(column => `CASE WHEN total <= $3 THEN ${column} END AS ${column}`);

/**
 * The lengths come from the heads of the values, and a value is read only if all up to it are within the bounds. The
 * first step beyond them is a row of nulls. One scan, since a join back to the table can read it anew for every step.
 */
const readSteps = `SELECT ${within.join(", ")}
FROM (
  SELECT function_id, ${columns.join(", ")}, sum(${length}) OVER (ORDER BY function_id) AS total
  FROM dbos.operation_outputs WHERE workflow_uuid = $1 ORDER BY function_id LIMIT $2 + 1
) AS sized
ORDER BY sized.function_id`;

interface StoredRun {
  readonly id: string;
  readonly status: string;
  readonly name: string | null;
  readonly application: string | null;
  readonly epoch: string | null;
}

/** What is stored of the run and its steps. `db` is in a transaction that shows one moment and is for this alone. */
export async function readStored(
  db: Queryable,
  { id, epoch }: AskedRun,
  { rows: maxRows, encodedBytes }: StoredBounds,
): Promise<StoredSteps | Unfit> {
  const [run] = (await db.query(readRun, [id])).rows as StoredRun[];
  if (!run) {
    return { failure: "missing_status" };
  }
  const { applicationName, workflowName } = metadataOfRuns;
  const isOfEpoch = epoch === undefined || run.epoch === epoch;
  // The ID too, since the database can have been asked for another: it has no lone surrogate.
  if (run.id !== id || !isOfEpoch || run.application !== applicationName || run.name !== workflowName) {
    return { failure: "wrong_scope" };
  }
  // A bitmap scan of a long run reads and sorts all of its rows before the limit, which the index alone stops at.
  await db.query("SET LOCAL enable_bitmapscan = off");
  const found = (await db.query(readSteps, [id, maxRows, encodedBytes])).rows as (StoredStep | Nulls)[];
  const rows = found.slice(0, maxRows).filter(row => row.function_id !== null);
  return { status: run.status, rows, isCut: rows.length < found.length };
}

/** The row of a step that is beyond the bounds. */
interface Nulls {
  readonly function_id: null;
}
