import { expect, it } from "vitest";

import { databaseUrl, randomName } from "../support/store/database.js";
import { durableProcess } from "../support/durable/child.ts";

const wrongPassword = databaseUrl("postgres", { user: randomName("quasit_nobody"), password: "wrong" });

it("a launch the database refuses names the cause and leaves the process free to launch again", async () => {
  const server = durableProcess();
  await expect(server.ask("openRefused", wrongPassword)).rejects.toThrow("password authentication failed");
  await server.ask("open", randomName("quasit_test"));
  await server.ask("ready");
  await server.ask("start", "one");
  expect(await server.ask("result", "one")).toBe("one 1 2");
});
