import { Client } from "pg";

// Child processes load this file with Node itself, which resolves no `.js` specifier to a `.ts` file.
import { testDatabaseUrl } from "./database-url.ts";

/** The admin URL pointed at another database, optionally as another role. */
export function databaseUrl(database: string, role?: { user: string; password: string }) {
  const url = new URL(testDatabaseUrl());
  url.pathname = `/${database}`;
  if (role) {
    url.username = role.user;
    url.password = role.password;
  }
  return url.toString();
}

/** Run statements as the admin, on the admin database unless another is named. */
export async function asAdmin(sql: string, database?: string, values?: unknown[]) {
  const client = new Client({ connectionString: database ? databaseUrl(database) : testDatabaseUrl() });
  await client.connect();
  try {
    return await client.query(sql, values);
  } finally {
    await client.end();
  }
}
