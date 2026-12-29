import { DBOS, type DBOSConfig } from "@dbos-inc/dbos-sdk";
import { NodePostgresDataSource } from "@dbos-inc/node-pg-datasource";

import { openPostgres } from "@quasit/store-postgres";

import { asAdmin, databaseUrl } from "../../../../store-postgres/test/admin.ts";

import { applicationData } from "./greeting.ts";

/** The SDK keeps one of these to listen for notifications and one for its background jobs. */
const systemSessions = 4;
const applicationSessions = 2;

/** The most sessions one worker holds on its database. */
export const sessionsPerWorker = systemSessions + applicationSessions;

/** The schema of the SDK's tables. Quasit's are in the database's default schema, as on a server. */
const systemSchema = "dbos";

/** A queue that is polled often, so that a test does not wait out the SDK's default of a second. */
export const testQueue = "tests";

/** Why this process opens no worker: the SDK keeps its runtime in globals, so it has one, or failed to launch one. */
let refusal: Error | undefined;

/**
 * Create the database and launch the SDK on it. A database that exists is refused, so the worker only ever uses, and
 * `close()` only ever drops, one of its own. `close()` first lets what is running finish.
 */
export async function openDurableWorker(database: string, firstLaunch = launch) {
  if (refusal) {
    throw refusal;
  }
  await asAdmin(`CREATE DATABASE ${database}`);
  refusal = new Error("This process already has a durable worker");
  const url = databaseUrl(database);
  const close = async () => {
    try {
      await shutdown();
    } finally {
      await asAdmin(`DROP DATABASE ${database} WITH (FORCE)`);
    }
  };
  try {
    await createTables(url);
    new NodePostgresDataSource(applicationData, applicationConfig(url), systemSchema);
    DBOS.setConfig(systemConfig(url));
    await firstLaunch();
  } catch (error) {
    refusal = error instanceof Error ? error : new Error(String(error));
    // Why the launch failed is what is worth reading, also when the drop then fails.
    await close().catch(() => undefined);
    throw refusal;
  }
  return { database, launch, shutdown, close };
}

async function createTables(url: string) {
  const stores = await openPostgres(url);
  await stores.close();
}

export const applicationConfig = (url: string) => ({ connectionString: url, max: applicationSessions });

/** Local execution only: no Conductor key, enterprise feature or export is configured. */
export const systemConfig = (url: string) =>
  ({
    name: "quasit-test",
    applicationVersion: "test",
    executorID: "test",
    systemDatabaseUrl: url,
    systemDatabaseSchemaName: systemSchema,
    systemDatabasePoolSize: systemSessions,
    maxConcurrentQueueDispatches: 1,
    enableOTLP: false,
    tracingEnabled: false,
    logLevel: "warn",
  }) satisfies DBOSConfig;

async function launch() {
  await DBOS.launch();
  await DBOS.registerQueue(testQueue, { minPollingIntervalMs: 20 });
}

const shutdown = () => DBOS.shutdown({ workflowCompletionTimeoutMS: 5_000 });

export type DurableWorker = Awaited<ReturnType<typeof openDurableWorker>>;
