import { expect, it } from "vitest";

import { connectMcp } from "../mcp-server.js";
import { serveRaw } from "../support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);
const inputSchema = { type: "object" };

it("marks read-only only a tool whose annotations carry readOnlyHint true", async () => {
  const tools = [
    { name: "reads", inputSchema, annotations: { readOnlyHint: true } },
    { name: "writes", inputSchema, annotations: { readOnlyHint: false } },
    { name: "silent", inputSchema, annotations: { destructiveHint: false, idempotentHint: true } },
    { name: "bare", inputSchema },
  ];
  const server = await serveRaw(tools, () => false);
  const listed = await connectMcp(server.url).list(signal());
  // A tool that is not read-only has no readOnly at all, not readOnly: false.
  expect(listed.map(tool => [tool.contract.name, Object.hasOwn(tool, "readOnly"), tool.readOnly])).toEqual([
    ["policy/reads", true, true],
    ["policy/writes", false, undefined],
    ["policy/silent", false, undefined],
    ["policy/bare", false, undefined],
  ]);
});
