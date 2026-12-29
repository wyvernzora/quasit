import { databaseUrl, openPool } from "../../../../store-postgres/test/database.js";

/** Run the statement on a session of its own and keep what it locked until the function returned is called. */
export async function holdLock(database: string, statement: string) {
  const pool = openPool(databaseUrl(database));
  const client = await pool.connect();
  await client.query(statement);
  return async () => {
    client.release(true);
    await pool.end();
  };
}
