import { DBOSClient } from "@dbos-inc/dbos-sdk";
// Internal, since `DBOS.migrate` logs to the console what it creates and the client keeps its connection to itself.
import { DBOSJSON } from "@dbos-inc/dbos-sdk/internal/serialization";
import { createSystemDatabase } from "@dbos-inc/dbos-sdk/internal/system_database";
import { GlobalLogger } from "@dbos-inc/dbos-sdk/internal/telemetry/logs";

import type { Queryable } from "../../store/queryable.js";
import { applicationName, type LibrarySettings } from "../library.js";
import { type LibraryLog, libraryLogger } from "../library-log.js";

export interface RunsDatabase {
  readonly client: DBOSClient;
  readonly pool: Queryable;
  /** Create the database if there is none, and the library's tables in it, as a launch would. */
  createTables(): Promise<void>;
  close(): Promise<void>;
}

/** Reach the library's database without launching the library: nothing is recovered, taken off the queue or executed. */
export async function openDatabase(
  { url, sessions }: Pick<LibrarySettings, "url" | "sessions">,
  log?: LibraryLog,
): Promise<RunsDatabase> {
  const logger = new GlobalLogger(undefined, { logger: libraryLogger(log) });
  const database = createSystemDatabase({
    systemDatabaseUrl: url,
    sysDbPoolSize: sessions,
    appName: applicationName,
    logger,
    serializer: DBOSJSON,
  });
  const { pool } = database;
  const client = await DBOSClient.create({
    systemDatabaseUrl: url,
    systemDatabasePool: pool,
    applicationName,
    logger,
  });
  return {
    client,
    pool,
    createTables: () => database.runMigrations(),
    close: () => database.destroy(),
  };
}
