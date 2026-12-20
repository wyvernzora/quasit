import { expect, it } from "vitest";

import { httpConnection, loadConnections, mcpConnection, type ConnectionDriver } from "@quasit/connections";
import type { HostTool } from "@quasit/core";

const schema = { type: "object" };
const closed: string[] = [];

// A driver the loader has never heard of: it publishes one echo tool per name the entry lists.
const echoDriver: ConnectionDriver = (name, entry, env, path) => {
  const listed = Array.isArray(entry.tools) ? entry.tools.filter(tool => typeof tool === "string") : [];
  const tools = listed.map((tool): HostTool => ({
    contract: { name: name + "/" + tool, description: path, input: schema, output: schema },
    driver: "echo",
    execute: input => Promise.resolve({ input, prefix: env.ECHO_PREFIX ?? "" }),
  }));
  return {
    source: { name, list: () => Promise.resolve(tools) },
    close: () => {
      closed.push(name);
      return Promise.resolve();
    },
  };
};

it("builds an entry with a driver the caller registers", async () => {
  const source = `
tickets-api: { driver: http, baseUrl: 'https://t.example' }
mirror: { driver: echo, tools: [ping, pong] }
`;
  const { sources, close } = loadConnections(source, { ECHO_PREFIX: ">" }, { http: httpConnection, echo: echoDriver });
  expect(sources.map(source => source.name)).toEqual(["tickets-api", "mirror"]);
  const tools = await sources[1]?.list(AbortSignal.abort());
  expect(tools?.map(tool => [tool.contract.name, tool.contract.description, tool.driver])).toEqual([
    ["mirror/ping", "/mirror", "echo"],
    ["mirror/pong", "/mirror", "echo"],
  ]);
  await expect(tools?.[0]?.execute({ a: 1 }, AbortSignal.abort())).resolves.toEqual({ input: { a: 1 }, prefix: ">" });
  await close();
  expect(closed).toEqual(["mirror"]);
});

it.each([
  ["an unregistered driver", "policy: { driver: grpc, url: 'https://p.example/mcp' }"],
  ["a driver that is not text", "policy: { driver: 7, url: 'https://p.example/mcp' }"],
  ["no driver", "policy: { url: 'https://p.example/mcp' }"],
])("names the registered drivers in order for %s", (_, source) => {
  expect(() => loadConnections(source, {}, { mcp: mcpConnection, echo: echoDriver })).toThrow(
    new Error("Expected mcp or echo at /policy/driver"),
  );
});

it.each([
  [
    "an entry that says type instead of driver",
    "policy: { type: mcp, url: 'https://p.example/mcp' }",
    "at /policy/driver",
  ],
  [
    "an HTTP entry that also says type",
    "t: { driver: http, type: http, baseUrl: 'https://t.example' }",
    "field /t/type",
  ],
  ["an MCP entry that also says type", "p: { driver: mcp, type: mcp, url: 'https://p.example/mcp' }", "field /p/type"],
])("rejects %s", (_, source, problem) => {
  expect(() => loadConnections(source, {}, { http: httpConnection, mcp: mcpConnection })).toThrow(problem);
});
