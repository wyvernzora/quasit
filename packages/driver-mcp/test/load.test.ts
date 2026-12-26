import { expect, it } from "vitest";

import { loadConnections } from "@quasit/connections";
import { mcpConnection } from "@quasit/driver-mcp";

import { serve } from "./server.js";

const drivers = { mcp: mcpConnection };

it.each([
  [
    "an unknown MCP key",
    "policy: { driver: mcp, url: 'https://p.example/mcp', baseUrl: 'https://p.example' }",
    "Unknown field in /policy",
  ],
  ["an MCP entry without a URL", "policy: { driver: mcp }", "/policy/url"],
  ["a non-URL MCP endpoint", "policy: { driver: mcp, url: policy }", "/policy/url"],
  ["an MCP endpoint with a fragment", "policy: { driver: mcp, url: 'https://p.example/mcp#x' }", "/policy/url"],
  [
    "a header the MCP transport sets",
    "policy: { driver: mcp, url: 'https://p.example/mcp', auth: { header: Mcp-Session-Id, secret: A } }",
    "/policy/auth/header",
  ],
])("rejects %s", (_, source, problem) => {
  expect(() => loadConnections(source, { A: "x" }, drivers)).toThrow(problem);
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
