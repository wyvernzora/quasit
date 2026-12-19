import { expect, test, vi } from "vitest";
import { z } from "zod";

import { connect } from "@quasit/client";

import { discoverTools, type ToolContext } from "../src/tools/discover.js";
import { inputSchema } from "../src/tools/input-schema.js";

import { endpoint, execution } from "./execution-fixture.js";
import { data } from "./fixture.js";
import { dataTable, mcp } from "./tool-fixture.js";

function discover(value: unknown) {
  return discoverTools({ getInputConnectionData: () => Promise.resolve(value) }, 0);
}

test("preserves each item's expressions and advertises only selected and full MCP lists and Data Table fields", async () => {
  const server = await endpoint(() => Promise.resolve({ type: "text", text: "ok" }));
  const { context } = execution(server.port, [{ name: "one" }, { name: "two" }]);
  const getInputConnectionData = vi.fn<ToolContext["getInputConnectionData"]>((_, index) => {
    const binding = String(context.getNodeParameter("prompt", index));
    return Promise.resolve([
      mcp(1.2, "first", ["read"]),
      [mcp(1.3, "second"), { ...dataTable(binding), privateKey: "local-only" }],
    ]);
  });
  const client = await connect({ port: server.port, token: data.token });
  try {
    for (const [index, item] of ["one", "two"].entries()) {
      const tools = await discoverTools({ getInputConnectionData }, index);
      expect(getInputConnectionData).toHaveBeenNthCalledWith(index + 1, "ai_tool", index);
      expect(tools.map(tool => tool.descriptor.name)).toEqual([
        "first_read",
        "second_read",
        "second_list",
        "Data_Table",
      ]);
      expect(tools.at(-1)?.descriptor).toEqual({
        name: "Data_Table",
        description: "Write " + item,
        inputSchema: {
          type: "object",
          properties: { id: { type: "number", description: "Row ID" } },
          required: ["id"],
          additionalProperties: false,
        },
      });
      const execute = vi.fn(() => null);
      await client.run({
        worker: "general",
        model: "example/text",
        prompt: "test",
        tools: tools.map(({ descriptor }) => ({ ...descriptor, execute })),
      });
      expect(server.open.mock.calls[index]?.[0].tools).toEqual(tools.map(tool => tool.descriptor));
      expect(execute).not.toHaveBeenCalled();
    }
  } finally {
    client.close();
  }
});

test.each([1.2, 1.3] as const)(
  "MCP %s keeps nested arrays, enum, optional, nullable and required independent",
  async version => {
    const [tool] = await discover(mcp(version, "remote", ["read"]));
    if (!tool) throw new Error("Missing MCP tool");
    expect(tool.descriptor).toMatchObject({
      name: "remote_read",
      description: `MCP ${String(version)} read`,
      inputSchema: {
        required: ["id", "status"],
        additionalProperties: false,
        properties: {
          id: { description: "Record ID", pattern: "^item-[0-9]+$" },
          status: { enum: ["new", "done", null] },
          note: { type: ["string", "null"] },
        },
      },
    });
    const valid = { id: "item-42", status: null };
    expect(tool.accepts(valid)).toBe(true);
    expect(tool.accepts({ ...valid, status: "new", note: null, rows: [[1, 2]] })).toBe(true);
    for (const args of [
      { id: "item-42" },
      { ...valid, id: "oops" },
      { ...valid, status: "bad" },
      { ...valid, rows: [] },
      { ...valid, rows: [[0]] },
      { ...valid, rows: [["1"]] },
      { ...valid, extra: true },
    ]) {
      expect(tool.accepts(args)).toBe(false);
    }
  },
);

test("supports a single tool, empty lists, open objects and schema-checked additional keys", async () => {
  for (const empty of [undefined, [], { tools: [] }]) await expect(discover(empty)).resolves.toEqual([]);
  const source = dataTable("standalone");
  expect((await discover(source))[0]?.source).toBe(source);
  for (const schema of [
    z.object({}).catchall(z.boolean()),
    z.record(z.boolean()),
    { type: "object", additionalProperties: { type: "boolean" } },
  ]) {
    const tool = inputSchema("lookup", schema);
    expect(tool.accepts({ enabled: true })).toBe(true);
    expect(tool.accepts({ enabled: 1 })).toBe(false);
  }
  expect(inputSchema("open", z.object({}).passthrough()).inputSchema.additionalProperties).toBe(true);
});

test("rejects bad names, duplicates across providers and sanitized provider failures", async () => {
  for (const name of ["", " ", "submit_response", "tool.x"])
    await expect(discover({ ...dataTable("test"), name })).rejects.toThrow(/name/);
  await expect(discover([mcp(1.2, "same"), mcp(1.3, "same")])).rejects.toThrow('Duplicate connected tool "same_read"');
  await expect(discoverTools({ getInputConnectionData: () => Promise.reject(new Error("secret")) }, 0)).rejects.toThrow(
    "Could not discover connected n8n tools.",
  );
});

test("reports unsupported schema features at their escaped field paths without running defaults", () => {
  const factory = vi.fn(() => "default");
  for (const field of [
    z.string().default(factory),
    z.string().refine(() => true),
    z.coerce.number().nullable(),
    z.string().trim(),
    z.string().regex(/x/i),
    z.date(),
    z.union([z.string(), z.number()]),
    z.number().min(5).min(2),
  ]) {
    expect(() => inputSchema("lookup", z.object({ "a/b~": z.array(field) }))).toThrow(
      'tool "lookup" at /inputSchema/properties/a~1b~0/items',
    );
  }
  expect(factory).not.toHaveBeenCalled();
  for (const field of [{ format: "email" }, { pattern: "[" }, { oneOf: [] }, { default: 42 }]) {
    expect(() => inputSchema("lookup", { type: "object", properties: { id: { type: "string", ...field } } })).toThrow(
      'tool "lookup" at /inputSchema/properties/id/' + String(Object.keys(field)[0]),
    );
  }
});
