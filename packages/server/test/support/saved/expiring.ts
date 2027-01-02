import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, onTestFinished } from "vitest";

import { type Expiring, keepExpiring } from "../../../dist/saved/expiry/expiring.js";

import { libraryRow } from "./occupying.js";
import { carryingOut, queued, type RunningWorkspace, startOf } from "./run-host.js";

const patience = { timeout: 20_000, interval: 20 };
const dayMs = 86_400_000;

/** Delete old runs until the test finishes, with a log that takes each entry and then fails. */
export function expiring({ pool }: RunningWorkspace, given: Partial<Expiring> = {}) {
  const log: Record<string, unknown>[] = [];
  const whole = { sessions: pool, library: DBOS, isUnderWay: () => false, ...given };
  const { look, close } = keepExpiring({
    ...whole,
    log: entry => {
      log.push(entry);
      throw new Error("Not written");
    },
  });
  onTestFinished(close);
  return { look, close, log };
}

/** As if the run had ended so many days ago and left its automation long ago, and its end had been looked at. */
export async function aged({ pool }: RunningWorkspace, runId: string, days: number) {
  await pool.query("UPDATE dbos.workflow_status SET completed_at = $2 WHERE workflow_uuid = $1", [
    runId,
    Date.now() - days * dayMs,
  ]);
  await pool.query("UPDATE quasit_run_admission SET ended_seen_at = 1 WHERE run_id = $1", [runId]);
  await pool.query(
    "UPDATE quasit_workflow_occupancy SET start_at = 0, end_at = 1 WHERE execution_id = $1 AND end_at IS NOT NULL",
    [runId],
  );
}

/** Runs that ended 62 days ago and of which nothing is owed, the last of them last, in an installation that is open. */
export async function expired(workspace: RunningWorkspace, count: number) {
  const { output } = await carryingOut(workspace);
  const runIds: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const runId = await queued(workspace, startOf(workspace, "single"));
    await output(runId);
    await aged(workspace, runId, 62 - index / 100);
    runIds.push(runId);
  }
  return runIds;
}

/** What is left of a run: whether the library has it, and its admission and whether that is marked. */
export async function leftOf(workspace: RunningWorkspace, runId: string) {
  const query = `SELECT deletion_planned_at IS NOT NULL AS "isMarked" FROM quasit_run_admission WHERE run_id = $1`;
  const [admission] = (await workspace.pool.query(query, [runId])).rows as { isMarked: boolean }[];
  const inLibrary = (await libraryRow(workspace, runId)) !== undefined;
  return { inLibrary, admission: admission && (admission.isMarked ? "marked" : "kept") };
}

export const whole = { inLibrary: true, admission: "kept" };
export const gone = { inLibrary: false, admission: undefined };

export const isGone = (workspace: RunningWorkspace, runId: string, message?: string) =>
  expect.poll(() => leftOf(workspace, runId), { ...patience, ...(message !== undefined && { message }) }).toEqual(gone);

/** Every row of the server and of the library that has the text in any column, by its table. */
export async function rowsNaming({ pool }: RunningWorkspace, text: string) {
  const listed = await pool.query(
    `SELECT tablename AS name, format('%I.%I', schemaname, tablename) AS source FROM pg_tables
      WHERE schemaname IN (current_schema(), 'dbos')`,
  );
  const tables = listed.rows as { name: string; source: string }[];
  // What is in bytes is told in hexadecimal.
  const rowsOf = ({
    name,
    source,
  }: (typeof tables)[number]) => `SELECT '${name}' AS place, to_jsonb(held) AS row FROM ${source} AS held
    WHERE strpos(held::text, $1) > 0 OR strpos(held::text, encode(convert_to($1, 'UTF8'), 'hex')) > 0`;
  const { rows } = await pool.query(`${tables.map(rowsOf).join(" UNION ALL ")} ORDER BY place, row`, [text]);
  return rows as { place: string; row: Record<string, unknown> }[];
}
