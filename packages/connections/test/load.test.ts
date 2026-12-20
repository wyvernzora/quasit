import { expect, it } from "vitest";

import { loadConnections } from "@quasit/connections";

import { echoDriver } from "./fake-drivers.js";

const drivers = { echo: echoDriver };

it.each([
  ["an empty file", ""],
  ["a file with only comments", "# no connections yet\n"],
])("loads no connections from %s", async (_, source) => {
  const { sources, close } = loadConnections(source, {}, drivers);
  expect(sources).toEqual([]);
  await close();
});

it.each([
  ["a multi-segment name", "tickets/api: { driver: echo, baseUrl: 'https://t.example' }", "/tickets/api"],
  ["a name with a dot", "tickets.api: { driver: echo, baseUrl: 'https://t.example' }", "/tickets.api"],
  ["an unknown driver", "policy: { driver: grpc, url: 'https://policy.example/mcp' }", "/policy/driver"],
  ["a missing driver", "policy: { baseUrl: 'https://policy.example' }", "/policy/driver"],
  [
    "a duplicate name",
    "t: { driver: echo, baseUrl: 'https://t.example' }\nt: { driver: echo, baseUrl: 'https://u.example' }",
    "unique",
  ],
  ["a YAML alias", "a: &x { driver: echo, baseUrl: 'https://t.example' }\nb: *x", "Alias"],
  ["a non-mapping file", "- tickets-api", /^Expected an object at \/$/],
  ["an empty entry", "policy:", "Expected an object at /policy"],
  ["a scalar entry", "policy: echo", "Expected an object at /policy"],
  ["a list entry", "policy: [echo]", "Expected an object at /policy"],
  ["an unresolved tag", "policy: !!binary ZWNobw==", "Unresolved tag"],
  [
    "a non-finite number",
    "policy: { driver: echo, tools: [.inf] }",
    "Expected JSON-compatible YAML with finite numbers",
  ],
  ["a key that is not text", "policy: { driver: echo, ? [a] : x }", "With stringKeys, all keys must be strings"],
])("rejects %s", (_, source, problem) => {
  expect(() => loadConnections(source, { A: "x" }, drivers)).toThrow(problem);
});
