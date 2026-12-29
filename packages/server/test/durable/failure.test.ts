import { expect, it } from "vitest";

import { asAdmin, databaseUrl, randomName } from "../../../store-postgres/test/database.js";
import { setVariables } from "../../../store-postgres/test/driver-parameters.js";
import { durableProcess } from "../support/durable/child.ts";

const wrongPassword = databaseUrl("postgres", { user: randomName("quasit_nobody"), password: "wrong" });

it("a missing URL fails before the process opens a socket", async () => {
  const without = durableProcess({ QUASIT_TEST_DATABASE_URL: undefined });
  await expect(without.ask("open", randomName("quasit_test"))).rejects.toThrow("Set QUASIT_TEST_DATABASE_URL");
  expect(await without.ask("dialled")).toEqual([]);
  const given = durableProcess();
  await given.ask("open", randomName("quasit_test"));
  expect(await given.ask("dialled")).toHaveLength(1);
});

it.each([
  ["no URL", "open", { QUASIT_TEST_DATABASE_URL: undefined }, "Set QUASIT_TEST_DATABASE_URL"],
  [
    "credentials the server refuses",
    "open",
    { QUASIT_TEST_DATABASE_URL: wrongPassword },
    "password authentication failed",
  ],
  ["an SDK that does not launch", "openFailing", {}, "The SDK did not launch"],
  ["a failed launch and a failed drop", "openFailingWithoutDatabase", {}, "The SDK did not launch"],
] as const)(
  "a worker with %s names that cause each time, and leaves no database",
  async (_, open, variables, cause) => {
    const database = randomName("quasit_test");
    const worker = durableProcess(variables);
    await expect(worker.ask(open, database)).rejects.toThrow(cause);
    await expect(worker.ask(open, database)).rejects.toThrow(cause);
    const left = await asAdmin("SELECT FROM pg_database WHERE datname = $1", undefined, [database]);
    expect(left.rowCount).toBe(0);
  },
);

it("a launch the database refuses names the cause and leaves the process free to launch again", async () => {
  const server = durableProcess();
  await expect(server.ask("openRefused", wrongPassword)).rejects.toThrow("password authentication failed");
  await server.ask("open", randomName("quasit_test"));
  await server.ask("ready");
  await server.ask("start", "one");
  expect(await server.ask("result", "one")).toBe("one 1 2");
});

it("a worker takes none of the SDK's variables from the run's environment", async () => {
  setVariables({ DBOS__CLOUD: "true", DBOS_SYSTEM_DATABASE_URL: "postgres://nobody@127.0.0.1:1/elsewhere" });
  const worker = durableProcess();
  await worker.ask("open", randomName("quasit_test"));
  expect(await worker.ask("greet", "one")).toBe("hello one");
});
