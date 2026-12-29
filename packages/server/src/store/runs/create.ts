import { codes, QuasitError, type RunHeader } from "@quasit/core";

import { failure, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** The object name of a commit in a SHA-1 or a SHA-256 repository, as every adapter checks it. */
const objectName = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A SHA-256 digest, as every adapter checks an overlay's. */
const digest = /^[0-9a-f]{64}$/;

const createRun = `INSERT INTO quasit_runs
(run_id, task, started_at, commit, test, overlay_digest, workflow_id, workflow_name, origin, failed_run)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`;

export async function insertRun(
  db: Queryable,
  { runId, task, startedAt, commit, test, overlayDigest, workflow, origin, failedRun }: RunHeader,
) {
  validNames(runId, task, workflow, failedRun);
  validCommit(commit);
  validOverlayDigest(overlayDigest);
  try {
    await db.query(createRun, [
      runId,
      task,
      startedAt,
      commit ?? null,
      test === true,
      overlayDigest ?? null,
      workflow?.id ?? null,
      workflow?.name ?? null,
      origin ?? null,
      failedRun ?? null,
    ]);
  } catch (error) {
    throw createFailure(error);
  }
}

function validNames(runId: string, task: string, workflow: RunHeader["workflow"], failedRun: string | undefined) {
  validText(runId, task, ...(workflow ? [workflow.id, workflow.name] : []));
  if (failedRun !== undefined) {
    validText(failedRun);
  }
}

function validCommit(commit: unknown) {
  if (commit !== undefined && (typeof commit !== "string" || !objectName.test(commit))) {
    throw new QuasitError(codes.invalid, "Commit is not a hexadecimal object name");
  }
}

function validOverlayDigest(overlayDigest: unknown) {
  if (overlayDigest !== undefined && (typeof overlayDigest !== "string" || !digest.test(overlayDigest))) {
    throw new QuasitError(codes.invalid, "Overlay digest is not a hexadecimal SHA-256 digest");
  }
}

function createFailure(error: unknown) {
  if ((error as { code?: unknown }).code === "23505") {
    return new QuasitError(codes.invalid, "Duplicate run");
  }
  return failure(error);
}
