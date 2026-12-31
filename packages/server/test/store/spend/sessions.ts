import type { Pool, PoolClient } from "pg";
import { expect, onTestFinished, vi } from "vitest";

import type { AttemptKey, Execution } from "../../../src/store/spend/attempt.js";
import { type GrantIdentity, reserveModelSpend, type SpendRequest } from "../../../src/store/spend/reserve.js";

/** Stand-ins for what the callers lock: the execution's owner, and its allowance for one grant. */
export const guardTables = `
CREATE TABLE fake_owner (kind text, id text, stopped boolean NOT NULL DEFAULT false, PRIMARY KEY (kind, id));
CREATE TABLE fake_allowance (kind text, id text, grant_key text, PRIMARY KEY (kind, id, grant_key));
`;

export const grant: GrantIdentity = { task: "sort", revision: "r1", provider: "fake", model: "small" };

const grantKey = ({ task, revision, provider, model }: GrantIdentity) =>
  JSON.stringify([task, revision, provider, model]);

/** An execution that runs, with an allowance for each of the grants. */
export async function startExecution(pool: Pool, execution: Execution, grants = [grant]) {
  const { kind, id } = execution;
  await pool.query("INSERT INTO fake_owner (kind, id) VALUES ($1, $2)", [kind, id]);
  for (const each of grants) {
    await pool.query("INSERT INTO fake_allowance VALUES ($1, $2, $3)", [kind, id, grantKey(each)]);
  }
  return (attempt: number, path = "0"): AttemptKey => ({ execution, path, attempt });
}

/** A session in a transaction, which is rolled back if the test leaves it open. */
export async function begin(pool: Pool) {
  const session = await pool.connect();
  onTestFinished(async () => {
    await session.query("ROLLBACK");
    session.release();
  });
  await session.query("BEGIN ISOLATION LEVEL READ COMMITTED");
  return session;
}

/** The owner is only shared, so what makes two reservations of one execution wait is the lock on the allowance. */
export async function lockAndReserve(session: PoolClient, request: SpendRequest) {
  const { kind, id } = request.key.execution;
  const owner = await session.query("SELECT FROM fake_owner WHERE kind = $1 AND id = $2 AND NOT stopped FOR SHARE", [
    kind,
    id,
  ]);
  if (owner.rowCount !== 1) {
    throw new Error("The owner has stopped");
  }
  const allowance = await session.query(
    "SELECT FROM fake_allowance WHERE kind = $1 AND id = $2 AND grant_key = $3 FOR UPDATE",
    [kind, id, grantKey(request.grant)],
  );
  expect(allowance.rowCount).toBe(1);
  return reserveModelSpend(session, request);
}

/** Reserve in a transaction of its own, committed also when the reservation is refused. */
export async function reserve(pool: Pool, request: SpendRequest) {
  const session = await pool.connect();
  try {
    await session.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    return await lockAndReserve(session, request);
  } finally {
    await session.query("COMMIT");
    session.release();
  }
}

export async function processId(session: PoolClient) {
  const { rows } = await session.query("SELECT pg_backend_pid() AS pid");
  return (rows[0] as { pid: number }).pid;
}

/**
 * Resolves once the session of that process waits for a lock, so that the test has met the race it is about. It gives
 * up before the 5 seconds of a test have passed, so that the test says why it failed.
 */
export async function untilBlocked(pool: Pool, pid: number) {
  await vi.waitFor(async () => {
    const { rows } = await pool.query("SELECT cardinality(pg_blocking_pids($1)) AS blockers", [pid]);
    expect(rows).toEqual([{ blockers: 1 }]);
  }, 4_000);
}

/** What the records of one execution add up to. */
export async function totals(pool: Pool, { kind, id }: Execution) {
  const sql = `SELECT count(*)::int AS requests, coalesce(sum(used_tokens), 0)::int AS used,
    (count(*) FILTER (WHERE used_tokens IS NULL))::int AS outstanding
  FROM quasit_model_spend WHERE execution_kind = $1 AND execution_id = $2`;
  return (await pool.query(sql, [kind, id])).rows[0] as unknown;
}
