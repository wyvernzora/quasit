import { DBOSClient } from "@dbos-inc/dbos-sdk";
import { DBOSJSON } from "@dbos-inc/dbos-sdk/internal/serialization";
import { createSystemDatabase } from "@dbos-inc/dbos-sdk/internal/system_database";
import { GlobalLogger } from "@dbos-inc/dbos-sdk/internal/telemetry/logs";
import { expect, onTestFinished, vi } from "vitest";

import type { CloseGate } from "../../../dist/durable/cancellation/gate.js";
import type { DecidingHost } from "../../../dist/durable/cancellation/reconcile.js";
import { askToCancel } from "../../../dist/durable/cancellation/request.js";
import { applicationName, runQueue } from "../../../dist/durable/library.js";
import { runWorkflowName } from "../../../dist/durable/workflow.js";
import { asAdmin, databaseUrl, openPool } from "../store/database.js";

import { hostedDatabase, patience } from "./hosted.ts";
import { holdLock } from "./lock.ts";
import { storedRun } from "./recorded.ts";

export const unhurried = (): AbortSignal => new AbortController().signal;

/** The claim of the execution that has a run which was put under way. */
export const claim = "claimed";

/** A database with the server's tables and the library's, on which nothing is launched. */
export async function unlaunched() {
  const { database } = await hostedDatabase();
  const logger = new GlobalLogger(undefined, { logLevel: "warn" });
  const url = databaseUrl(database);
  const library = createSystemDatabase({
    systemDatabaseUrl: url,
    appName: applicationName,
    logger,
    serializer: DBOSJSON,
  });
  onTestFinished(() => library.destroy());
  await library.runMigrations();
  const client = await DBOSClient.create({
    systemDatabaseUrl: url,
    systemDatabasePool: library.pool,
    applicationName,
    logger,
  });
  const pool = openPool(url);
  onTestFinished(() => pool.end());
  const enqueue = async (id: string, epoch = "present") => {
    const options = { workflowName: runWorkflowName, queueName: runQueue, workflowID: id, appVersion: epoch };
    await client.enqueue(options, id);
  };
  return {
    database,
    library,
    client,
    pool,
    enqueue,
    /** Put a run on the queue and take it off as an execution does. */
    begin: async (id: string) => {
      await enqueue(id);
      await change(database, id, `status = 'PENDING', owner_xid = '${claim}'`);
    },
  };
}

export type Unlaunched = Awaited<ReturnType<typeof unlaunched>>;

export const change = (database: string, id: string, columns: string) =>
  asAdmin(`UPDATE dbos.workflow_status SET ${columns} WHERE workflow_uuid = $1`, database, [id]);

/** The intent of a run as another session sees it. */
export async function storedIntent(database: string, id: string) {
  const query = "SELECT actor, requested_at, resolution FROM quasit_run_cancellation WHERE run_id = $1";
  return (await asAdmin(query, database, [id])).rows[0] as
    { actor: string; requested_at: number; resolution: string | null } | undefined;
}

/** What another session sees of a run and of its intent. */
export async function facts(database: string, id: string) {
  const run = await storedRun(database, id);
  const intent = await storedIntent(database, id);
  return { status: run?.status, owner: run?.owner_xid, resolution: intent?.resolution, actor: intent?.actor };
}

/** A gate that closes at once. */
export const closing = () => vi.fn<CloseGate>(() => Promise.resolve());

/** What decides the cancellations of the runs, none of which is executed. */
export const decidingHost = ({ pool, library }: Unlaunched, given: Partial<DecidingHost> = {}) => ({
  sessions: pool,
  library,
  closeGate: closing(),
  ...given,
});

export const ask = ({ pool }: Pick<Unlaunched, "pool">, runId: string, actor = "ada") =>
  askToCancel(pool, { runId, actor, signal: unhurried() });

/** Resolves once so many sessions wait for a lock. */
export const lockWaiters = (database: string, count: number) =>
  expect
    .poll(async () => {
      const query = "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
      return (await asAdmin(query, database)).rowCount;
    }, patience)
    .toBe(count);

/** Keep the run called one locked until the function returned is called. */
export const holdOne = (database: string) =>
  holdLock(database, "BEGIN; SELECT FROM dbos.workflow_status WHERE workflow_uuid = 'one' FOR UPDATE");

/** Let both go for the row of the run called one, in this order, while it is locked. */
export async function inTurn<First, Second>(
  database: string,
  first: () => Promise<First>,
  second: () => Promise<Second>,
) {
  const unlock = await holdOne(database);
  const before = first();
  await lockWaiters(database, 1);
  const after = second();
  await lockWaiters(database, 2);
  await unlock();
  return [await before, await after] as const;
}
