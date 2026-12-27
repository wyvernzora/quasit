import { expect, it } from "vitest";

import { connectionsOf } from "@quasit/connections";
import { mcpConnection } from "@quasit/driver-mcp";

import { secretsOf } from "../../connections/test/secrets.js";

import { serve } from "./server.js";

const drivers = { mcp: mcpConnection };

it.each([
  [
    "an unknown MCP key",
    { policy: { driver: "mcp", url: "https://p.example/mcp", baseUrl: "https://p.example" } },
    "Unknown field in /policy",
  ],
  ["an MCP entry without a URL", { policy: { driver: "mcp" } }, "/policy/url"],
  ["a non-URL MCP endpoint", { policy: { driver: "mcp", url: "policy" } }, "/policy/url"],
  ["an MCP endpoint with a fragment", { policy: { driver: "mcp", url: "https://p.example/mcp#x" } }, "/policy/url"],
  [
    "a header the MCP transport sets",
    {
      policy: {
        driver: "mcp",
        url: "https://p.example/mcp",
        auth: { header: "Mcp-Session-Id", secret: "a" },
      },
    },
    "/policy/auth/header",
  ],
])("rejects %s", (_, source, problem) => {
  expect(() => connectionsOf(source, secretsOf({ a: "x" }), drivers)).toThrow(problem);
});

it("loads an MCP connection without contacting its server and names a missing secret", async () => {
  const { received, origin } = await serve();
  const source = {
    policy: {
      driver: "mcp",
      url: `${origin}/mcp`,
      auth: { header: "Authorization", secret: "policy-token" },
    },
  };
  const { sources, close } = connectionsOf(source, secretsOf({ "policy-token": "Bearer p0licy" }), drivers);
  expect(sources.map(source => source.name)).toEqual(["policy"]);
  await close();
  expect(received).toEqual([]);
  expect(() => connectionsOf(source, secretsOf({}), drivers)).toThrow(
    "Secret policy-token for connection policy is not set",
  );
});
