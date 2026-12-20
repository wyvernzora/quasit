import { expect, it } from "vitest";

import { httpConnection, loadConnections, mcpConnection } from "@quasit/connections";

import { serve } from "./server.js";

const drivers = { http: httpConnection, mcp: mcpConnection };

const valid = `
tickets-api:
  driver: http
  baseUrl: https://tickets.internal.example/api
  auth: { header: Authorization, secret: TICKETS_TOKEN }
policy_v2:
  driver: http
  baseUrl: https://policy.internal.example
`;

it("loads each HTTP connection as a source with one request tool and no network access", async () => {
  const { sources, close } = loadConnections(valid, { TICKETS_TOKEN: "Bearer t0ken" }, drivers);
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
  const { sources, close } = loadConnections(source, {}, drivers);
  expect(sources).toEqual([]);
  await close();
});

it.each([
  ["an unknown key", "tickets-api: { driver: http, baseUrl: 'https://t.example', retries: 2 }", "/tickets-api/retries"],
  [
    "an unknown auth key",
    "t: { driver: http, baseUrl: 'https://t.example', auth: { header: K, secret: A, v: x } }",
    "/t/auth/v",
  ],
  [
    "a header the tool sets",
    "t: { driver: http, baseUrl: 'https://t.example', auth: { header: Content-Type, secret: A } }",
    "/t/auth/header",
  ],
  ["a multi-segment name", "tickets/api: { driver: http, baseUrl: 'https://t.example' }", "/tickets/api"],
  ["a name with a dot", "tickets.api: { driver: http, baseUrl: 'https://t.example' }", "/tickets.api"],
  ["an unknown driver", "policy: { driver: grpc, url: 'https://policy.example/mcp' }", "/policy/driver"],
  [
    "an unknown MCP key",
    "policy: { driver: mcp, url: 'https://p.example/mcp', baseUrl: 'https://p.example' }",
    "/policy/baseUrl",
  ],
  ["an MCP entry without a URL", "policy: { driver: mcp }", "/policy/url"],
  ["a non-URL MCP endpoint", "policy: { driver: mcp, url: policy }", "/policy/url"],
  ["an MCP endpoint with a fragment", "policy: { driver: mcp, url: 'https://p.example/mcp#x' }", "/policy/url"],
  [
    "a header the MCP transport sets",
    "policy: { driver: mcp, url: 'https://p.example/mcp', auth: { header: Mcp-Session-Id, secret: A } }",
    "/policy/auth/header",
  ],
  ["a missing driver", "policy: { baseUrl: 'https://policy.example' }", "/policy/driver"],
  ["a non-URL base", "t: { driver: http, baseUrl: tickets }", "/t/baseUrl"],
  ["a base with credentials", "t: { driver: http, baseUrl: 'https://u:p@t.example' }", "/t/baseUrl"],
  ["a base with a query", "t: { driver: http, baseUrl: 'https://t.example/?a=1' }", "/t/baseUrl"],
  ["a non-HTTP base", "t: { driver: http, baseUrl: 'file:///etc' }", "/t/baseUrl"],
  [
    "a duplicate name",
    "t: { driver: http, baseUrl: 'https://t.example' }\nt: { driver: http, baseUrl: 'https://u.example' }",
    "unique",
  ],
  ["a YAML alias", "a: &x { driver: http, baseUrl: 'https://t.example' }\nb: *x", "Alias"],
  ["a non-mapping file", "- tickets-api", "Expected an object at /"],
])("rejects %s", (_, source, problem) => {
  expect(() => loadConnections(source, { A: "x" }, drivers)).toThrow(problem);
});

it.each([
  ["missing", {}],
  ["empty", { TICKETS_TOKEN: "" }],
  ["inherited", Object.create({ TICKETS_TOKEN: "Bearer inherited" }) as Record<string, string>],
  ["not a header value", { TICKETS_TOKEN: "Bearer t0ken\r\nX-Injected: 1" }],
])("names the variable and connection but no value when the secret is %s", (_, env) => {
  let message = "";
  try {
    loadConnections(valid, env, drivers);
  } catch (error) {
    message = String(error);
  }
  expect(message).toContain("TICKETS_TOKEN");
  expect(message).toContain("tickets-api");
  for (const fragment of ["t0ken", "inherited", "Injected"]) expect(message).not.toContain(fragment);
});

it("loads an MCP connection without contacting its server and names a missing secret", async () => {
  const { received, origin } = await serve();
  const source = `policy:\n  driver: mcp\n  url: ${origin}/mcp\n  auth: { header: Authorization, secret: POLICY_TOKEN }\n`;
  const { sources, close } = loadConnections(source, { POLICY_TOKEN: "Bearer p0licy" }, drivers);
  expect(sources.map(source => source.name)).toEqual(["policy"]);
  await close();
  expect(received).toEqual([]);
  expect(() => loadConnections(source, {}, drivers)).toThrow(
    "Environment variable POLICY_TOKEN for connection policy is missing or empty",
  );
});
