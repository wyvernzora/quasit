import { subscribe, unsubscribe } from "node:diagnostics_channel";

import { expect, onTestFinished, test } from "vitest";

import { asAdmin, databaseUrl, openPool } from "./database.js";
import { testDatabaseUrl } from "./database-url.js";
import { driverParameters, otherServer, setVariables } from "./driver-parameters.js";

/** Count the client sockets this process opens until the test finishes. */
function countSockets() {
  const opened = { count: 0 };
  const onSocket = () => {
    opened.count += 1;
  };
  subscribe("net.client.socket", onSocket);
  onTestFinished(() => {
    unsubscribe("net.client.socket", onSocket);
  });
  return opened;
}

test("a missing URL fails saying what to set, before any socket is opened", async () => {
  const sockets = countSockets();
  await asAdmin("SELECT 1");
  expect(sockets.count).toBe(1);
  setVariables({ QUASIT_TEST_DATABASE_URL: undefined });
  const missing = "Set QUASIT_TEST_DATABASE_URL to an admin URL of a Postgres server";
  await expect(asAdmin("SELECT 1")).rejects.toThrow(missing);
  expect(() => databaseUrl("other")).toThrow(missing);
  expect(sockets.count).toBe(1);
});

test.each([
  ["another scheme", "socket://tester:secret@/tmp?db=admin", "must start with postgres:// or postgresql://"],
  ["no host", "postgres:///admin", "must be a URL that names a host"],
  ["no host after credentials", "postgres://tester:secret@/admin", "must be a URL that names a host"],
  ["no user", "postgres://db.example/admin", "must name a user"],
  ["no database", "postgres://tester:secret@db.example:5432/", "must name a database"],
  ["a query", "postgres://tester:secret@db.example/admin?options=-c%20search_path%3Dother", "must have no query"],
  ["an empty query", "postgres://tester:secret@db.example/admin?", "must have no query"],
  ["a port over the range", "postgres://tester:secret@db.example:65536/admin", "must have a port from 1 to 65535"],
  ["port 0", "postgres://tester:secret@db.example:0/admin", "must have a port from 1 to 65535"],
  ["port 0 before a tab", "postgres://tester:secret@db.example:0\t/admin", "must have a port from 1 to 65535"],
])("a URL with %s is refused before any socket is opened", async (_, url, reason) => {
  const sockets = countSockets();
  setVariables({ QUASIT_TEST_DATABASE_URL: url });
  await expect(asAdmin("SELECT 1")).rejects.toThrow(new Error(`QUASIT_TEST_DATABASE_URL ${reason}`));
  expect(sockets.count).toBe(0);
});

test.each([
  ["postgres://tester:secret@db.example/admin", 5432],
  ["postgresql://tester@db.example:6000/admin", 6000],
])("no PG variable changes where a test connects to %s", async (url, port) => {
  setVariables({ ...otherServer, QUASIT_TEST_DATABASE_URL: url });
  const named = { host: "db.example", port, user: "tester" };
  expect(driverParameters({ connectionString: testDatabaseUrl() })).toEqual({ ...named, database: "admin" });
  expect(new URL(testDatabaseUrl()).port).toBe(String(port));
  const pool = openPool(databaseUrl("other"));
  expect(driverParameters(pool.options)).toEqual({ ...named, database: "other" });
  await pool.end();
});
