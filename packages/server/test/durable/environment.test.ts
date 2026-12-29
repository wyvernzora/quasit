import { expect, it } from "vitest";

import { databaseUrl, randomName } from "../../../store-postgres/test/database.js";
import { engineEpoch } from "../../dist/durable/library.js";
import { durableProcess } from "../support/durable/child.ts";
import { storedRun } from "../support/durable/recorded.ts";

it("none of the library's variables changes what a run is stored and executed as", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess({
    DBOS__APPVERSION: "ambient",
    DBOS__VMID: "ambient",
    DBOS__APPID: "ambient",
    DBOS__CLOUD: "true",
    DBOS_APP_NAME: "ambient",
    DBOS_SYSTEM_DATABASE_URL: "postgres://nobody@127.0.0.1:1/elsewhere",
  });
  await server.ask("open", database);
  await server.ask("ready");
  await server.ask("start", "one");
  await expect
    .poll(() => storedRun(database, "one"), { timeout: 10_000 })
    .toMatchObject({
      status: "SUCCESS",
      application_version: engineEpoch,
      executor_id: "quasit-server",
      application_id: "",
      application_name: "quasit",
    });
});

it("a launch, a run and a close reach the database only, listen nowhere and write nothing", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database);
  await server.ask("ready");
  await server.ask("start", "one");
  await server.ask("result", "one");
  expect(await server.ask("isListening")).toBe(false);
  await server.ask("closeRuns", "0");
  const { hostname, port } = new URL(databaseUrl(database));
  const reached = [`${hostname}:${port}`];
  expect(await server.ask("dialled")).toEqual(reached);
  expect(server.output()).toBe("");
  // Both probes see what they are there to see.
  await server.ask("dialOut", "49151");
  expect(await server.ask("dialled")).toEqual([...reached, "127.0.0.1:49151"]);
  await server.ask("listen");
  expect(await server.ask("isListening")).toBe(true);
});

it("an empty epoch, for which the library would take the environment's, is refused before the launch", async () => {
  const server = durableProcess({ DBOS__APPVERSION: "ambient" });
  // A launch that is tried after all fails too, and creates no database.
  const nobody = databaseUrl("postgres", { user: randomName("quasit_nobody"), password: "wrong" });
  const refused = server.ask("openRefused", nobody, { epoch: "" });
  await expect(refused).rejects.toThrow("The epoch of durable runs is empty");
  expect(await server.ask("dialled")).toEqual([]);
  await server.ask("open", randomName("quasit_test"));
});
