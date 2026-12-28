import { expect, it } from "vitest";

import { connectionsOf } from "@quasit/connections";

import { echoDriver } from "./support/fake-drivers.js";
import { secretsOf } from "./secrets.js";

const drivers = { echo: echoDriver };

it("builds no connections from an empty object", async () => {
  const { sources, close } = connectionsOf({}, secretsOf({}), drivers);
  expect(sources).toEqual([]);
  await close();
});

it.each([
  ["a multi-segment name", { "tickets/api": { driver: "echo" } }, "Invalid connection name at /"],
  ["a name with a dot", { "tickets.api": { driver: "echo" } }, "Invalid connection name at /"],
  ["an unknown driver", { policy: { driver: "grpc", url: "https://policy.example/mcp" } }, "/policy/driver"],
  ["a missing driver", { policy: { baseUrl: "https://policy.example" } }, "/policy/driver"],
  ["a value that is not an object", ["tickets-api"], /^Expected an object at \/$/],
  ["an empty entry", { policy: null }, "Expected an object at /policy"],
  ["a scalar entry", { policy: "echo" }, "Expected an object at /policy"],
  ["a list entry", { policy: ["echo"] }, "Expected an object at /policy"],
])("rejects %s", (_, value, problem) => {
  expect(() => connectionsOf(value, secretsOf({ A: "x" }), drivers)).toThrow(problem);
});
