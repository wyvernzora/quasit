import { randomUUID } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import type { CheckRequest, ExplicitScope } from "../../../saved/check/queue.js";
import type { Digest, ObjectId } from "../../../saved/identity/ids.js";
import { guarded, validText } from "../../failure.js";
import type { Queryable } from "../../queryable.js";
import { lockHeads } from "../draft/heads.js";

/**
 * Selections that someone asked a test or a review of, each kept until its check has run or its pin has expired. The
 * reference keeps the snapshot from being deleted for as long as the row is there. An expired row is no longer
 * answered, but only its removal lets the snapshot go, so `collectSnapshots` removes the expired pins first. The pin of
 * a test has the digests of what the test may do and of its answers, so that it is of that test alone.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_selection_pin (
  id text PRIMARY KEY,
  actor text NOT NULL,
  snapshot_id text NOT NULL REFERENCES quasit_snapshot,
  context_id text NOT NULL,
  scope text NOT NULL,
  root_task text,
  case_id text,
  permissions text,
  fixtures text,
  expires_at timestamptz NOT NULL,
  CONSTRAINT quasit_selection_pin_scope CHECK (CASE scope
    WHEN 'test' THEN num_nulls(root_task, permissions, fixtures) = 0
    WHEN 'review' THEN num_nonnulls(root_task, case_id, permissions, fixtures) = 0
    ELSE false
  END)
);
CREATE INDEX IF NOT EXISTS quasit_selection_pin_snapshot ON quasit_selection_pin (snapshot_id);
`;

export interface Pin {
  /** Of a snapshot that someone selected, which need not be the draft any more. */
  readonly request: CheckRequest<ExplicitScope>;
  readonly actor: string;
}

export type AcquiredPin =
  | { readonly status: "pinned"; readonly pinId: string }
  /** The selected snapshot is gone. */
  | { readonly status: "stale" };

interface PinRow {
  readonly actor: string;
  readonly snapshotId: string;
  readonly contextId: string;
  readonly kind: string;
  readonly root: ObjectId | null;
  readonly caseId: string | null;
  readonly permissions: Digest | null;
  readonly fixtures: Digest | null;
}

/**
 * Locks the snapshot as its foreign key does. A delete that is under way is so waited for and seen, where the key alone
 * would fail the statement and with it the transaction of the caller. The lock is taken in a query of its own, since
 * Postgres would otherwise read the clock before it waits.
 */
const insertPin = `WITH held AS MATERIALIZED (SELECT id FROM quasit_snapshot WHERE id = $2 FOR KEY SHARE)
INSERT INTO quasit_selection_pin
  (id, snapshot_id, actor, context_id, scope, root_task, case_id, permissions, fixtures, expires_at)
SELECT $1, id, $3, $4, $5, $6, $7, $8, $9, clock_timestamp() + $10::double precision * interval '1 millisecond'
FROM held`;

const selectPin = `SELECT actor, snapshot_id AS "snapshotId", context_id AS "contextId", scope AS kind,
  root_task AS root, case_id AS "caseId", permissions, fixtures
FROM quasit_selection_pin WHERE id = $1 AND expires_at > clock_timestamp()`;

/** After the schema of the saved tables. One simple query, as that one. */
export async function applyPinSchema(db: Queryable) {
  await db.query(schema);
}

function scopeOf({ kind, root, caseId, permissions, fixtures }: PinRow): ExplicitScope {
  if (kind === "test" && root !== null && permissions !== null && fixtures !== null) {
    return { kind, root, ...(caseId !== null && { caseId }), test: { permissions, fixtures } };
  }
  if (kind === "review") {
    return { kind };
  }
  throw new QuasitError(codes.internal, "A stored pin cannot be read");
}

/** The root, the case and both digests of a test, as their columns have them. */
function testedOf(scope: ExplicitScope) {
  if (scope.kind === "review") {
    return [null, null, null, null];
  }
  const { root, caseId = null, test } = scope;
  return [root, caseId, test.permissions, test.fixtures];
}

/**
 * Keep the snapshot of `request` for `lifetimeMs` from when its locks are held. `session` is one connection inside
 * a read committed transaction of the caller, which holds the lock of the workspace from here to its end.
 */
export async function acquirePin(
  session: Queryable,
  { request, actor }: Pin,
  lifetimeMs: number,
): Promise<AcquiredPin> {
  const { snapshotId, contextId, scope } = request;
  const tested = testedOf(scope);
  validText(actor, snapshotId, contextId, ...tested.filter(value => value !== null));
  if (!Number.isSafeInteger(lifetimeMs) || lifetimeMs < 1) {
    throw new QuasitError(codes.invalid, "The lifetime of a pin must be a positive number of whole milliseconds");
  }
  await lockHeads(session);
  const pinId = randomUUID();
  const values = [pinId, snapshotId, actor, contextId, scope.kind, ...tested, lifetimeMs];
  const { rowCount } = await guarded(session.query(insertPin, values));
  return rowCount === 1 ? { status: "pinned", pinId } : { status: "stale" };
}

/** What was asked and by whom, or undefined if the pin is unknown, released or expired. The caller decides who may. */
export async function readPin(db: Queryable, pinId: string): Promise<Pin | undefined> {
  validText(pinId);
  const [row] = (await guarded(db.query(selectPin, [pinId]))).rows as PinRow[];
  if (!row) {
    return undefined;
  }
  const { actor, snapshotId, contextId } = row;
  return { request: { snapshotId, contextId, scope: scopeOf(row) }, actor };
}

const selectActors = `SELECT DISTINCT actor FROM quasit_selection_pin
WHERE snapshot_id = $1 AND context_id = $2 AND scope = $3 AND root_task IS NOT DISTINCT FROM $4
  AND case_id IS NOT DISTINCT FROM $5 AND permissions IS NOT DISTINCT FROM $6
  AND fixtures IS NOT DISTINCT FROM $7 AND expires_at > clock_timestamp()`;

/** Everyone who still waits for exactly this check. */
export async function waitingActors(db: Queryable, { snapshotId, contextId, scope }: Pin["request"]) {
  const { rows } = await guarded(db.query(selectActors, [snapshotId, contextId, scope.kind, ...testedOf(scope)]));
  return (rows as Pick<Pin, "actor">[]).map(({ actor }) => actor);
}

/**
 * Let go of what the pin holds. One that is gone already stays gone. A transaction that also locks the workspace locks
 * it first.
 */
export async function releasePin(db: Queryable, pinId: string) {
  validText(pinId);
  await guarded(db.query("DELETE FROM quasit_selection_pin WHERE id = $1", [pinId]));
}

export async function removeExpiredPins(db: Queryable) {
  await guarded(db.query("DELETE FROM quasit_selection_pin WHERE expires_at <= clock_timestamp()"));
}
