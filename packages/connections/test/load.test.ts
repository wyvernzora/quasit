import { expect, it } from "vitest";

import { connectionsOf } from "@quasit/connections";

import { echoDriver } from "./support/fake-drivers.js";
import { secretsOf } from "./secrets.js";

const drivers = { echo: echoDriver };

it.each([
  ["a multi-segment name", { "tickets/api": { driver: "echo" } }, "Invalid connection name at /"],
  ["a value that is not an object", ["tickets-api"], /^Expected an object at \/$/],
  ["a scalar entry", { policy: "echo" }, "Expected an object at /policy"],
])("rejects %s", (_, value, problem) => {
  expect(() => connectionsOf(value, secretsOf({ A: "x" }), drivers)).toThrow(problem);
});
