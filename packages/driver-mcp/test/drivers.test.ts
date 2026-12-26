import { expect, it } from "vitest";

import { loadConnections } from "@quasit/connections";
import { mcpConnection } from "@quasit/driver-mcp";

it.each([
  [
    "an MCP entry that also says type",
    "p: { driver: mcp, type: mcp, url: 'https://p.example/mcp' }",
    "Unknown field in /p",
  ],
])("rejects %s", (_, source, problem) => {
  expect(() => loadConnections(source, {}, { mcp: mcpConnection })).toThrow(problem);
});
