import { DBOSClient } from "@dbos-inc/dbos-sdk";
import { DBOSJSON } from "@dbos-inc/dbos-sdk/internal/serialization";
import { createSystemDatabase } from "@dbos-inc/dbos-sdk/internal/system_database";
import { GlobalLogger } from "@dbos-inc/dbos-sdk/internal/telemetry/logs";
import type { Pool, PoolClient } from "pg";
import { expect, onTestFinished } from "vitest";

import type { Sessions } from "../../../dist/durable/changes/transaction.js";
import { applicationName, runQueue } from "../../../dist/durable/library.js";
import { runWorkflowName } from "../../../dist/durable/workflow.js";
import { asAdmin, databaseUrl, openPool } from "../store/database.js";

import { hostedDatabase, patience } from "./hosted.ts";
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

/** Resolves once so many sessions wait for a lock. */
export const lockWaiters = (database: string, count: number) =>
  expect
    .poll(async () => {
      const query = "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
      return (await asAdmin(query, database)).rowCount;
    }, patience)
    .toBe(count);

/** What becomes of a commit: its answer is lost, or it is lost itself. */
export type Fate = "unanswered" | "unsent";

/** The sessions of the pool, whose commits come to these ends in turn. Any after them is as usual. */
export function losingCommits(pool: Pool, ...fates: Fate[]): Sessions {
  const query = (session: PoolClient) => async (text: string, values?: unknown[]) => {
    const fate = text === "COMMIT" ? fates.shift() : undefined;
    if (fate !== "unsent") {
      const answer = await session.query(text, values);
      if (fate === undefined) {
        return answer;
      }
    }
    throw new Error("Connection terminated unexpectedly");
  };
  const connect = async () => {
    const session = await pool.connect();
    const release = (isBroken?: boolean) => {
      session.release(isBroken);
    };
    return Object.assign(Object.create(session) as PoolClient, { query: query(session), release });
  };
  return { connect: connect as Pool["connect"] };
}
