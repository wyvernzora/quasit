import { NodePostgresDataSource } from "@dbos-inc/node-pg-datasource";

import { openPostgres } from "@quasit/store-postgres";

import type { LibraryOptions } from "../../../dist/durable/library.js";
import { type DurableRuns, openDurableRuns } from "../../../dist/durable/runs.js";
import type { StartUpOptions } from "../../../dist/durable/start-up/decision.js";
import { asAdmin, databaseUrl } from "../../../../store-postgres/test/admin.ts";

import { applicationData } from "./greeting.ts";
import { recordedBody, recordTables } from "./recorded.ts";

/** The library keeps one of these to listen for notifications and one for its background jobs. */
const librarySessions = 4;
const applicationSessions = 2;

/** The most sessions one worker holds on its database. */
export const sessionsPerWorker = librarySessions + applicationSessions;

/** How long a worker that is shut down lets what is running finish. */
const graceMs = 5_000;

/** What a test may change about a launch. */
export type LaunchOptions = Pick<LibraryOptions, "epoch" | "concurrency"> & StartUpOptions;

/** Why this process opens no worker: the library keeps its runtime in globals, so it has one, or failed to launch one. */
let refusal: Error | undefined;

/**
 * Create the database and launch the library on it. A database that exists is refused, so the worker only ever uses,
 * and `close()` only ever drops, one of its own. `close()` first lets what is running finish.
 */
export async function openDurableWorker(database: string, options: LaunchOptions = {}, open = openDurableRuns) {
  if (refusal) {
    throw refusal;
  }
  await asAdmin(`CREATE DATABASE ${database}`);
  const drop = () => asAdmin(`DROP DATABASE ${database} WITH (FORCE)`);
  try {
    await createTables(database);
    const worker = await reopenDurableWorker(database, options, open);
    const close = async () => {
      try {
        await worker.shutdown();
      } finally {
        await drop();
      }
    };
    return { ...worker, close };
  } catch (error) {
    refusal = error instanceof Error ? error : new Error(String(error));
    // Why the launch failed is what is worth reading, also when the drop then fails.
    await drop().catch(() => undefined);
    throw refusal;
  }
}

/** Launch the library on a database that another worker created, and leave it there. */
export async function reopenDurableWorker(database: string, options: LaunchOptions = {}, open = openDurableRuns) {
  refusal = new Error("This process already has a durable worker");
  const url = databaseUrl(database);
  new NodePostgresDataSource(applicationData, applicationConfig(url));
  const body = recordedBody(database);
  const launch = () => open({ url, body, pollingIntervalMs: 20, sessions: librarySessions, ...options });
  let runs: DurableRuns = await launch();
  return {
    database,
    runs: () => runs,
    launch: async () => {
      runs = await launch();
    },
    shutdown: () => runs.close(graceMs),
  };
}

async function createTables(database: string) {
  const stores = await openPostgres(databaseUrl(database));
  await stores.close();
  await asAdmin(recordTables, database);
}

export const applicationConfig = (url: string) => ({ connectionString: url, max: applicationSessions });

export type DurableWorker = Awaited<ReturnType<typeof openDurableWorker>>;
