import { expect, it } from "vitest";

import { connectMcp, serveMcp, text, type McpTool } from "../mcp-server.js";
import { secret, serve } from "../server.js";

const draft2020 = "https://json-schema.org/draft/2020-12/schema";
const signal = () => AbortSignal.timeout(5000);
const object = { type: "object" } as const;

const tool = (name: string, inputSchema: object = { type: "object" }): McpTool => ({
  definition: {
    name,
    description: "Look up " + name,
    inputSchema: inputSchema as McpTool["definition"]["inputSchema"],
  },
  call: () => text(name),
});

it("lists every page of tools under the connection namespace with the foreign tier", async () => {
  const lookup = { type: "object", properties: { id: { type: "string" } }, required: ["id"] };
  const tools = [tool("read", lookup), tool("search"), tool("audit.log")];
  const { received, url } = await serveMcp(tools, { pageSize: 2 });
  const listed = await connectMcp(url).list(signal());
  expect(
    listed.map(({ contract, driver, schemaTier }) => [
      contract.name,
      contract.description,
      contract.input,
      driver,
      schemaTier,
    ]),
  ).toEqual([
    ["policy/read", "Look up read", { $schema: draft2020, ...lookup }, "mcp", "foreign"],
    ["policy/search", "Look up search", { $schema: draft2020, type: "object" }, "mcp", "foreign"],
    ["policy/audit.log", "Look up audit.log", { $schema: draft2020, type: "object" }, "mcp", "foreign"],
  ]);
  expect(received.length).toBeGreaterThan(0);
  for (const headers of received) {
    expect(headers.authorization).toBe(secret);
  }
});

it("keeps a declared dialect, leaves out tools that cannot be bound and does not compile schemas", async () => {
  const draft07 = { $schema: "http://json-schema.org/draft-07/schema#", type: "object" };
  const external = { type: "object", properties: { x: { $ref: "https://other.example/schema" } } };
  const tuple = { type: "object", properties: { pair: { items: [{}, {}] } } };
  const tools = [
    tool("kept", draft07),
    tool("has space"),
    tool("a/b"),
    tool("twice"),
    tool("twice"),
    tool("external", external),
    tool("unknown-keyword", { type: "object", allowed: true }),
    tool("draft-07-tuple", tuple),
  ];
  const { url } = await serveMcp(tools);
  const listed = await connectMcp(url).list(signal());
  // The engine compiles only the tools a run binds, and fails that run if one does not compile.
  expect(listed.map(({ contract }) => [contract.name, contract.input])).toEqual([
    ["policy/kept", draft07],
    ["policy/external", { $schema: draft2020, ...external }],
    ["policy/unknown-keyword", { $schema: draft2020, type: "object", allowed: true }],
    ["policy/draft-07-tuple", { $schema: draft2020, ...tuple }],
  ]);
});

it("cuts a description to the 4096 characters that an inference task accepts", async () => {
  const exact = "d".repeat(4096);
  const tools = [
    { definition: { name: "exact", description: exact, inputSchema: object }, call: () => text("") },
    { definition: { name: "long", description: exact + "e", inputSchema: object }, call: () => text("") },
  ];
  const pair = "d".repeat(4095) + "\u{1F600}";
  tools.push({ definition: { name: "pair", description: pair, inputSchema: object }, call: () => text("") });
  const { url } = await serveMcp(tools);
  const listed = await connectMcp(url).list(signal());
  expect(listed.map(({ contract }) => contract.description)).toEqual([exact, exact, "d".repeat(4095)]);
});

it("does not follow a redirect to another origin or send the credential there", async () => {
  const other = await serve();
  const redirecting = await serve((_, response) => {
    response.writeHead(307, { location: other.origin + "/mcp" }).end();
  });
  await expect(connectMcp(redirecting.origin + "/mcp", "X-Api-Key").list(signal())).rejects.toThrow();
  expect(redirecting.received).toHaveLength(1);
  expect(redirecting.received[0]?.headers["x-api-key"]).toBe(secret);
  expect(other.received).toEqual([]);
});
