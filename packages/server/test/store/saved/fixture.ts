import { Client } from "pg";
import { onTestFinished } from "vitest";

import { applySavedSchema } from "../../../src/store/saved/schema.js";
import { initializeInstallation } from "../../../src/store/saved/bootstrap.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { randomName } from "../../support/store/database.js";

export const digests = { membership: "digest of no members", settings: "digest of no settings" };

const tables = [
  "quasit_task_version",
  "quasit_case_version",
  "quasit_snapshot",
  "quasit_snapshot_task",
  "quasit_snapshot_case",
  "quasit_settings_version",
  "quasit_validation",
  "quasit_review",
  "quasit_activation",
  "quasit_workspace",
];

/** The saved tables in a namespace of their own, with two sessions on them that end with the test. */
export async function savedTables(url: string) {
  const namespace = randomName("saved");
  const connect = async () => {
    const client = new Client({ connectionString: url });
    await client.connect();
    onTestFinished(() => client.end());
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${namespace}; SET search_path = ${namespace}`);
    return client;
  };
  const session = await connect();
  await applySavedSchema(session);
  return { session, observer: await connect() };
}

/** Every row of every table, as text. */
export async function contents(db: Queryable) {
  const rows = tables.map(table => `SELECT '${table}' AS "table", saved::text AS row FROM ${table} AS saved`);
  return (await db.query(`${rows.join(" UNION ALL ")} ORDER BY 1, 2`)).rows;
}

/** Do `work` in a transaction of the session, which is rolled back if it rejects. */
export async function inTransaction<Result>(session: Client, work: () => Promise<Result>) {
  await session.query("BEGIN");
  try {
    const result = await work();
    await session.query("COMMIT");
    return result;
  } catch (error) {
    await session.query("ROLLBACK");
    throw error;
  }
}

export const initialize = (session: Client) => inTransaction(session, () => initializeInstallation(session, digests));
