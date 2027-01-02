import { codes, QuasitError } from "@quasit/core";

import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** What one activation changes for one automation. It is new where nothing of its ID was in force before. */
export interface AutomationMove {
  readonly automationId: string;
  readonly isNew: boolean;
  readonly action: boolean;
  readonly timer: boolean;
  /** No longer among the settings. */
  readonly retired: boolean;
}

export interface AuthorityKey {
  readonly kind: "connection" | "grant";
  readonly subjectId: string;
}

/** That what a subject gives access to, or whether it does, is another by this activation. */
export interface AuthorityMove extends AuthorityKey {
  readonly isNew: boolean;
  readonly revoked: boolean;
}

/** A new value of a secret, or its deletion. */
export interface SecretMove {
  readonly name: string;
  readonly deleted: boolean;
}

export interface Moves {
  readonly automations: readonly AutomationMove[];
  readonly authorities: readonly AuthorityMove[];
  readonly secrets: readonly SecretMove[];
}

/** Every count comes as text, as Postgres has a `bigint`. */
type Row = Readonly<Record<string, string>>;

const lockAutomations = `SELECT workflow_id, action_generation, timer_generation, effective_at::text
FROM quasit_workflow_guard WHERE workflow_id = ANY($1::text[]) ORDER BY workflow_id COLLATE "C" FOR UPDATE`;

/** Whoever locks more than one count does it in this order, so that nobody waits for a transaction that waits for it. */
export const authorityOrder = 'ORDER BY kind COLLATE "C", subject_id COLLATE "C"';

const lockAuthorities = `SELECT kind, subject_id, generation FROM quasit_authority
WHERE (kind, subject_id) IN (SELECT * FROM unnest($1::text[], $2::text[]))
${authorityOrder} FOR UPDATE`;

const lockSecrets = `SELECT name, generation FROM quasit_secret_generation
WHERE name = ANY($1::text[]) ORDER BY name COLLATE "C" FOR UPDATE`;

const writeAutomations = `INSERT INTO quasit_workflow_guard
SELECT * FROM unnest($1::text[], $2::bigint[], $3::bigint[], $4::double precision[], $5::boolean[])
ON CONFLICT (workflow_id) DO UPDATE SET action_generation = excluded.action_generation,
  timer_generation = excluded.timer_generation, effective_at = excluded.effective_at, retired = excluded.retired`;

const writeAuthorities = `INSERT INTO quasit_authority
SELECT * FROM unnest($1::text[], $2::text[], $3::bigint[], $4::boolean[])
ON CONFLICT (kind, subject_id) DO UPDATE SET generation = excluded.generation, revoked = excluded.revoked`;

const writeSecrets = `INSERT INTO quasit_secret_generation
SELECT * FROM unnest($1::text[], $2::bigint[], $3::boolean[])
ON CONFLICT (name) DO UPDATE SET generation = excluded.generation, deleted = excluded.deleted`;

const next = (generation: string | undefined) => String(BigInt(generation ?? 0) + 1n);

/** A count that is gone cannot be gone on with: what was decided under an earlier one would hold again. */
function requireCounted(row: Row | undefined, isNew: boolean) {
  if (!row && !isNew) {
    throw new QuasitError(codes.internal, "A count of what an operator changed is missing");
  }
  return row;
}

async function locked(session: Queryable, sql: string, ...keys: (readonly string[])[]) {
  return (await guarded(session.query(sql, keys))).rows as readonly Row[];
}

const authorityKey = (kind: string | undefined, subjectId: string | undefined) => JSON.stringify([kind, subjectId]);

export interface LockedGenerations {
  /** Write the counts after the moves, those of timers with the time at which they took effect. */
  readonly advance: (effectiveAt: number) => Promise<void>;
}

/**
 * Lock the counters of all that moves, in one order: automations, then authorities, then secrets, each by the bytes of
 * its key. `session` holds the lock of the workspace.
 */
export async function lockGenerations(session: Queryable, moves: Moves): Promise<LockedGenerations> {
  const { automations, authorities, secrets } = moves;
  const ids = automations.map(({ automationId }) => automationId);
  const kinds = authorities.map(({ kind }) => kind);
  const subjects = authorities.map(({ subjectId }) => subjectId);
  const names = secrets.map(({ name }) => name);
  const automationRows = await locked(session, lockAutomations, ids);
  const authorityRows = await locked(session, lockAuthorities, kinds, subjects);
  const secretRows = await locked(session, lockSecrets, names);
  const byId = new Map(automationRows.map(row => [row.workflow_id, row]));
  const byKey = new Map(authorityRows.map(row => [authorityKey(row.kind, row.subject_id), row]));
  const byName = new Map(secretRows.map(row => [row.name, row]));
  return {
    advance: async effectiveAt => {
      const guards = automations.map(move => nextGuard(move, byId.get(move.automationId), effectiveAt));
      const counts = authorities.map(({ kind, subjectId, isNew }) =>
        next(requireCounted(byKey.get(authorityKey(kind, subjectId)), isNew)?.generation),
      );
      const revoked = authorities.map(move => move.revoked);
      await guarded(session.query(writeAutomations, columnsOf(guards)));
      await guarded(session.query(writeAuthorities, [kinds, subjects, counts, revoked]));
      const values = names.map(name => next(byName.get(name)?.generation));
      await guarded(session.query(writeSecrets, [names, values, secrets.map(({ deleted }) => deleted)]));
    },
  };
}

type Guard = readonly [id: string, action: string, timer: string, effectiveAt: string, retired: boolean];

function nextGuard(move: AutomationMove, stored: Row | undefined, effectiveAt: number): Guard {
  const { automationId, isNew, action, timer, retired } = move;
  const row = requireCounted(stored, isNew);
  return [
    automationId,
    action || !row ? next(row?.action_generation) : String(row.action_generation),
    timer || !row ? next(row?.timer_generation) : String(row.timer_generation),
    timer || !row ? String(effectiveAt) : String(row.effective_at),
    retired,
  ];
}

const columnsOf = (guards: readonly Guard[]) => [0, 1, 2, 3, 4].map(column => guards.map(guard => guard[column]));
