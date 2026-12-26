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
  [
    "a multi-segment name",
    "tickets/api: { driver: echo, baseUrl: 'https://t.example' }",
    "Invalid connection name at /",
  ],
  ["a name with a dot", "tickets.api: { driver: echo, baseUrl: 'https://t.example' }", "Invalid connection name at /"],
  ["an unknown driver", "policy: { driver: grpc, url: 'https://policy.example/mcp' }", "/policy/driver"],
  ["a missing driver", "policy: { baseUrl: 'https://policy.example' }", "/policy/driver"],
  [
    "a duplicate name",
    "t: { driver: echo, baseUrl: 'https://t.example' }\nt: { driver: echo, baseUrl: 'https://u.example' }",
    "Invalid YAML (DUPLICATE_KEY) at line 2, column 1",
  ],
  ["a YAML alias", "a: &x { driver: echo, baseUrl: 'https://t.example' }\nb: *x", "Alias"],
  ["a non-mapping file", "- tickets-api", /^Expected an object at \/$/],
  ["an empty entry", "policy:", "Expected an object at /policy"],
  ["a scalar entry", "policy: echo", "Expected an object at /policy"],
  ["a list entry", "policy: [echo]", "Expected an object at /policy"],
  ["an unresolved tag", "policy: !!binary ZWNobw==", "Invalid YAML (TAG_RESOLVE_FAILED) at line 1, column 9"],
  [
    "a non-finite number",
    "policy: { driver: echo, tools: [.inf] }",
    "Expected JSON-compatible YAML with finite numbers",
  ],
  [
    "a key that is not text",
    "policy: { driver: echo, ? [a] : x }",
    "Invalid YAML (NON_STRING_KEY) at line 1, column 27",
  ],
])("rejects %s", (_, source, problem) => {
  expect(() => loadConnections(source, { A: "x" }, drivers)).toThrow(problem);
});

it.each([
  ["a duplicate key", "key: FAKE_SECRET\nkey: x\n", "Invalid YAML (DUPLICATE_KEY) at line 2, column 1"],
  ["an unresolved tag", "key: !secret FAKE_SECRET\n", "Invalid YAML (TAG_RESOLVE_FAILED) at line 1, column 6"],
  ["an unclosed flow mapping", "key: { a: FAKE_SECRET\n", "Invalid YAML (BAD_INDENT) at line 2, column 1"],
])("reports %s by code and position without quoting the file", (_, source, problem) => {
  expect(() => loadConnections(source, {}, drivers)).toThrow(new Error(problem));
});
