import { isDeepStrictEqual } from "node:util";

import { codes, QuasitError } from "@quasit/core";

import type { RunSelectors } from "../../../durable/admission/selectors.js";
import { selectorsText } from "../../../durable/frames/saved-run/argument.js";
import { checkSelectors } from "../../../durable/frames/schemas.js";
import type { AdmittedSelection } from "../../../saved/read/argument.js";
import type { SavedRunAdmission } from "../../../saved/read/reader.js";
import { guarded, validText } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

export interface NewAdmission extends AdmittedSelection {
  readonly id: string;
  readonly automationId: string | null;
  /** Who asked for the run, for one that somebody did. */
  readonly actor: string | null;
  /** By the database's clock. */
  readonly admittedAt: number;
}

const selected = ["origin", "activation_id", "snapshot_id", "settings_id", "validation_id", "root_task_id", "case_id"];

/** What the columns of `selected` repeat of the selectors. */
const columnsOf = ({ origin, basis, snapshot, settings, validation, root }: RunSelectors) => [
  ...[origin, basis.kind === "live" ? basis.activationId : null],
  ...[snapshot.id, settings.id, validation.id, root],
  basis.kind === "test" && basis.case ? basis.case.id : null,
];

const insertRow = `INSERT INTO quasit_run_admission
  (run_id, digest, workflow_id, actor, admitted_at, selectors, ${selected.join(", ")})
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`;

/** Keep what a run is admitted by, in the transaction that queues it. Rejects for an ID that an admitted run has. */
export async function insertAdmission(session: Queryable, admission: NewAdmission) {
  const { id, digest, automationId, actor, admittedAt, selectors } = admission;
  const bytes = Buffer.from(selectorsText(selectors));
  const values = [id, digest, automationId, actor, admittedAt, bytes, ...columnsOf(selectors)];
  await guarded(session.query(insertRow, values));
}

const readRow = `SELECT digest, selectors, workflow_id AS "automationId", deletion_planned_at IS NOT NULL AS "isDeletionPlanned",
  json_build_array(${selected.join(", ")}) AS columns
FROM quasit_run_admission WHERE run_id = $1`;

interface AdmissionRow extends Pick<SavedRunAdmission, "digest" | "automationId" | "isDeletionPlanned"> {
  readonly selectors: Uint8Array;
  readonly columns: readonly (string | null)[];
}

function storedSelectors({ selectors: bytes, columns }: AdmissionRow): RunSelectors {
  try {
    const selectors: unknown = JSON.parse(Buffer.from(bytes).toString());
    checkSelectors(selectors);
    if (isDeepStrictEqual(columnsOf(selectors as RunSelectors), columns)) {
      return selectors as RunSelectors;
    }
  } catch {
    // Its own error may quote what is stored.
  }
  throw new QuasitError(codes.internal, "A stored admission is not of what its row says");
}

const readKept = "SELECT FROM quasit_run_admission WHERE run_id = $1 AND deletion_planned_at IS NULL";

/** Whether the run was admitted and is to stay. It looks at nothing else, so it takes the same for an ID without a run. */
export async function isKept(db: Queryable, id: string) {
  validText(id);
  return ((await guarded(db.query(readKept, [id]))).rowCount ?? 0) > 0;
}

/**
 * What a run was admitted by, or nothing for one that was not admitted or is gone. Rejects for a row whose selectors
 * are not in their form or not those of its columns. Reads nothing of the library.
 */
export async function admissionOf(db: Queryable, id: string): Promise<SavedRunAdmission | undefined> {
  validText(id);
  const [row] = (await guarded(db.query(readRow, [id]))).rows as AdmissionRow[];
  if (!row) {
    return undefined;
  }
  const { digest, automationId, isDeletionPlanned } = row;
  return { id, digest, automationId, selectors: storedSelectors(row), isDeletionPlanned };
}
