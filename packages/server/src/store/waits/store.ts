import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

export type WaitKind = "time" | "approval";

/** What became of a wait. Only an answer of a person approves or refuses. */
export type WaitOutcome = "reached" | "approved" | "refused" | "expired";

/** Why a run ended before it went on after a wait. */
export type WaitRunEnd = "cancelled" | "engine_changed" | "other";

/** All times are epoch milliseconds of the server's clock, not the database's. */
export interface NewWait {
  /** Names this one question for good. */
  readonly id: string;
  readonly runId: string;
  readonly path: string;
  /** The number by which the library knows the saved `open` of the call. Its result is the next one. */
  readonly position: number;
  readonly kind: WaitKind;
  readonly beganAt: number;
  readonly dueAt: number;
}

/** A wait is open while it has neither an outcome nor a `runEnd`. */
export interface RunWait extends NewWait {
  readonly outcome: WaitOutcome | null;
  readonly endedAt: number | null;
  readonly runEnd: WaitRunEnd | null;
  /** Who answered, as the caller names them. */
  readonly actor: string | null;
  /** The sealed answer. */
  readonly answer: string | null;
  /** When the run was last taken up before the result of the wait was saved. */
  readonly resumedAt: number | null;
}

export type WaitEnd = { readonly endedAt: number } & (
  | { readonly outcome: "reached" | "expired"; readonly answered?: undefined }
  | {
      readonly outcome: "approved" | "refused";
      /** Who answered and the sealed answer. */
      readonly answered: { readonly actor: string; readonly answer: string };
    }
);

/** Idempotent. The allowed words are left to the types, since a check here could not take another one later. */
export const waitsTable = `
CREATE TABLE IF NOT EXISTS quasit_run_wait (
  id text PRIMARY KEY,
  run_id text NOT NULL,
  path text NOT NULL,
  position integer NOT NULL,
  kind text NOT NULL,
  began_at double precision NOT NULL,
  due_at double precision NOT NULL,
  outcome text,
  ended_at double precision,
  run_end text,
  actor text,
  answer text,
  resumed_at double precision,
  CHECK ((outcome IS NULL) = (ended_at IS NULL)),
  CHECK ((actor IS NULL) = (answer IS NULL))
);
CREATE INDEX IF NOT EXISTS quasit_run_wait_run ON quasit_run_wait (run_id);
CREATE INDEX IF NOT EXISTS quasit_run_wait_open
  ON quasit_run_wait (due_at, id COLLATE "C") WHERE outcome IS NULL AND run_end IS NULL;
`;

const columns = `id, run_id AS "runId", path, position, kind, began_at AS "beganAt", due_at AS "dueAt",
  outcome, ended_at AS "endedAt", run_end AS "runEnd", actor, answer, resumed_at AS "resumedAt"`;

const insertWait = `INSERT INTO quasit_run_wait (id, run_id, path, position, kind, began_at, due_at)
VALUES ($1, $2, $3, $4, $5, $6, $7)`;

const readById = `SELECT ${columns} FROM quasit_run_wait WHERE id = $1`;

const readByRun = `SELECT ${columns} FROM quasit_run_wait WHERE run_id = $1 ORDER BY began_at, position`;

const endOpen = `UPDATE quasit_run_wait SET outcome = $2, ended_at = $3, actor = $4, answer = $5
WHERE id = $1 AND outcome IS NULL AND run_end IS NULL RETURNING ${columns}`;

const setRunEnd = "UPDATE quasit_run_wait SET run_end = $2 WHERE id = $1 AND run_end IS NULL";

/**
 * Write a wait that begins. As with the other functions here that write, `session` is in a transaction of the caller,
 * which holds the lock of the run until the commit.
 */
export async function writeWait(session: Queryable, wait: NewWait) {
  const { id, runId, path, position, kind, beganAt, dueAt } = wait;
  validText(id, runId, path);
  await guarded(session.query(insertWait, [id, runId, path, position, kind, beganAt, dueAt]));
}

export async function readWait(session: Queryable, id: string) {
  validText(id);
  const [wait] = await waitsOf(session, readById, [id]);
  return wait;
}

/** All waits of the run, the first to begin first. */
export async function readWaitsOfRun(session: Queryable, runId: string): Promise<readonly RunWait[]> {
  validText(runId);
  return waitsOf(session, readByRun, [runId]);
}

/** End an open wait and return it. Undefined, and nothing is changed, if it was not open. */
export async function endWait(session: Queryable, id: string, { outcome, endedAt, answered }: WaitEnd) {
  const { actor, answer } = answered ?? { actor: null, answer: null };
  validText(id, actor ?? "", answer ?? "");
  const [ended] = await waitsOf(session, endOpen, [id, outcome, endedAt, actor, answer]);
  return ended;
}

/** Record why the run ended before it went on. The first reason stays, and so does an outcome that there is. */
export async function endRunOfWait(session: Queryable, id: string, runEnd: WaitRunEnd) {
  validText(id);
  await guarded(session.query(setRunEnd, [id, runEnd]));
}

async function waitsOf(session: Queryable, statement: string, values: unknown[]) {
  const { rows } = await guarded(session.query(statement, values));
  return rows as RunWait[];
}
