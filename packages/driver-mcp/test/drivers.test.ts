import { expect, it } from "vitest";

import { connectionsOf } from "@quasit/connections";
import { mcpConnection } from "@quasit/driver-mcp";

import { secretsOf } from "../../connections/test/secrets.js";

it.each([
  [
    "an MCP entry that also says type",
    { p: { driver: "mcp", type: "mcp", url: "https://p.example/mcp" } },
    "Unknown field in /p",
  ],
])("rejects %s", (_, source, problem) => {
  expect(() => connectionsOf(source, secretsOf({}), { mcp: mcpConnection })).toThrow(problem);
});
