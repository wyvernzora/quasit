import { expect, it } from "vitest";

import { loadConnections } from "@quasit/connections";

import { serve } from "./server.js";

const valid = `
tickets-api:
  type: http
  baseUrl: https://tickets.internal.example/api
  auth: { header: Authorization, secret: TICKETS_TOKEN }
policy_v2:
  type: http
  baseUrl: https://policy.internal.example
`;

it("loads each HTTP connection as a source with one request tool and no network access", async () => {
  const { sources, close } = loadConnections(valid, { TICKETS_TOKEN: "Bearer t0ken" });
  expect(sources.map(source => source.name)).toEqual(["tickets-api", "policy_v2"]);
  const listed = await Promise.all(sources.map(source => source.list(AbortSignal.abort())));
  expect(listed.map(tools => tools.map(tool => [tool.contract.name, tool.driver, tool.schemaTier]))).toEqual([
    [["tickets-api/request", "http", undefined]],
    [["policy_v2/request", "http", undefined]],
  ]);
  await expect(close()).resolves.toBeUndefined();
});

it.each([
  ["an empty file", ""],
  ["a file with only comments", "# no connections yet\n"],
])("loads no connections from %s", async (_, source) => {
  const { sources, close } = loadConnections(source, {});
  expect(sources).toEqual([]);
  await close();
});

it.each([
  ["an unknown key", "tickets-api: { type: http, baseUrl: 'https://t.example', retries: 2 }", "/tickets-api/retries"],
  [
    "an unknown auth key",
    "t: { type: http, baseUrl: 'https://t.example', auth: { header: K, secret: A, v: x } }",
    "/t/auth/v",
  ],
  [
    "a header the tool sets",
    "t: { type: http, baseUrl: 'https://t.example', auth: { header: Content-Type, secret: A } }",
    "/t/auth/header",
  ],
  ["a multi-segment name", "tickets/api: { type: http, baseUrl: 'https://t.example' }", "/tickets/api"],
  ["a name with a dot", "tickets.api: { type: http, baseUrl: 'https://t.example' }", "/tickets.api"],
  ["an unknown type", "policy: { type: grpc, url: 'https://policy.example/mcp' }", "/policy/type"],
  [
    "an unknown MCP key",
    "policy: { type: mcp, url: 'https://p.example/mcp', baseUrl: 'https://p.example' }",
    "/policy/baseUrl",
  ],
  ["an MCP entry without a URL", "policy: { type: mcp }", "/policy/url"],
  ["a non-URL MCP endpoint", "policy: { type: mcp, url: policy }", "/policy/url"],
  ["an MCP endpoint with a fragment", "policy: { type: mcp, url: 'https://p.example/mcp#x' }", "/policy/url"],
  [
    "a header the MCP transport sets",
    "policy: { type: mcp, url: 'https://p.example/mcp', auth: { header: Mcp-Session-Id, secret: A } }",
    "/policy/auth/header",
  ],
  ["a missing type", "policy: { baseUrl: 'https://policy.example' }", "/policy/type"],
  ["a non-URL base", "t: { type: http, baseUrl: tickets }", "/t/baseUrl"],
  ["a base with credentials", "t: { type: http, baseUrl: 'https://u:p@t.example' }", "/t/baseUrl"],
  ["a base with a query", "t: { type: http, baseUrl: 'https://t.example/?a=1' }", "/t/baseUrl"],
  ["a non-HTTP base", "t: { type: http, baseUrl: 'file:///etc' }", "/t/baseUrl"],
  [
    "a duplicate name",
    "t: { type: http, baseUrl: 'https://t.example' }\nt: { type: http, baseUrl: 'https://u.example' }",
    "unique",
  ],
  ["a YAML alias", "a: &x { type: http, baseUrl: 'https://t.example' }\nb: *x", "Alias"],
  ["a non-mapping file", "- tickets-api", "Expected an object at /"],
])("rejects %s", (_, source, problem) => {
  expect(() => loadConnections(source, { A: "x" })).toThrow(problem);
});

it.each([
  ["missing", {}],
  ["empty", { TICKETS_TOKEN: "" }],
  ["inherited", Object.create({ TICKETS_TOKEN: "Bearer inherited" }) as Record<string, string>],
  ["not a header value", { TICKETS_TOKEN: "Bearer t0ken\r\nX-Injected: 1" }],
])("names the variable and connection but no value when the secret is %s", (_, env) => {
  let message = "";
  try {
    loadConnections(valid, env);
  } catch (error) {
    message = String(error);
  }
  expect(message).toContain("TICKETS_TOKEN");
  expect(message).toContain("tickets-api");
  for (const fragment of ["t0ken", "inherited", "Injected"]) expect(message).not.toContain(fragment);
});

it("loads an MCP connection without contacting its server and names a missing secret", async () => {
  const { received, origin } = await serve();
  const source = `policy:\n  type: mcp\n  url: ${origin}/mcp\n  auth: { header: Authorization, secret: POLICY_TOKEN }\n`;
  const { sources, close } = loadConnections(source, { POLICY_TOKEN: "Bearer p0licy" });
  expect(sources.map(source => source.name)).toEqual(["policy"]);
  await close();
  expect(received).toEqual([]);
  expect(() => loadConnections(source, {})).toThrow(
    "Environment variable POLICY_TOKEN for connection policy is missing or empty",
  );
});
