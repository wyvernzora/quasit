import { expect, test, vi } from "vitest";

import { connectedTools } from "../src/tools/callbacks.js";

import { endpoint, execution } from "./execution-fixture.js";
import { dataTable, mcp } from "./tool-fixture.js";

const table = {
  name: "Table",
  type: "n8n-nodes-base.dataTableTool",
  typeVersion: 1.1,
  disabled: false,
};
const query = "={{ /*n8n-auto-generated-fromAI-override*/ $fromAI('id', ``, 'number') }}";
const inputs = [{ name: "A" }, { name: "B" }];

test("blocks an unsafe batch before item zero can write even when errors continue", async () => {
  const server = await endpoint(async ({ call }) => {
    await call("Data_Table", { id: 42 });
    return { type: "text", text: "unexpected" };
  });
  const { run, context } = execution(server.port, inputs);
  context.continueOnFail = () => true;
  const write = vi.fn();
  context.getParentNodes.mockImplementation((_, options) =>
    options?.connectionType === "ai_tool"
      ? [
          { ...table, name: "static", parameters: { query } },
          {
            ...table,
            parameters: {
              toolDescription: "=Read {{ $json.name }}",
              columns: { value: { binding: "={{ $json.name }}" } },
              query,
            },
          },
        ]
      : [],
  );
  context.getInputConnectionData.mockResolvedValue({ ...dataTable("upsert"), invoke: write });
  const [items] = await run();
  expect(items?.map(item => item.pairedItem)).toEqual([{ item: 0 }, { item: 1 }]);
  for (const item of items ?? []) expect(item.json.error).toMatch(/Loop Over Items.*Batch Size 1/);
  expect(context.getParentNodes).toHaveBeenCalledWith("Quasit", {
    includeNodeParameters: true,
    connectionType: "ai_tool",
    depth: 1,
  });
  expect(context.getInputConnectionData).not.toHaveBeenCalled();
  expect(server.open).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

test.each([
  "={{ $itemIndex }}",
  "={{ $fromAI('id') + $json.name }}",
  "={{ $fromAI('id', $json.name) }}",
  "={{ $fromAI('id') }}-{{ $json.name }}",
  "={{ $fromAI('id', `key ${$json.name}`) }}",
  "={{ $fromAI('id') /* }} {{ $json.name */ }}",
  "={{ malformed",
])("rejects nested expressions and mixed placeholders without evaluating %s", async binding => {
  const { context } = execution(0, inputs);
  context.getParentNodes.mockReturnValue([{ ...table, parameters: { filters: { conditions: [{ binding }] } } }]);
  await expect(connectedTools(context, 0)).rejects.toThrow("Loop Over Items");
  expect(context.getInputConnectionData).not.toHaveBeenCalled();
});

test.each(["'Key'", "`Key\nfor lookup`"])("accepts a static $fromAI description %s in a batch", async description => {
  const { context } = execution(0, inputs);
  const binding = query.replace("``", description);
  context.getParentNodes.mockReturnValue([{ ...table, parameters: { binding } }]);
  await expect(connectedTools(context, 1)).resolves.toEqual([]);
  expect(context.getInputConnectionData).toHaveBeenCalledWith("ai_tool", 1);
});

test("requires inspectable parameters for active tools and allows single-item expressions", async () => {
  const batch = execution(0, inputs);
  batch.context.getParentNodes.mockReturnValue([table]);
  await expect(connectedTools(batch.context, 0)).rejects.toThrow("Loop Over Items");
  const single = execution(0, [{ name: "B" }]);
  single.context.getParentNodes.mockReturnValue([{ ...table, parameters: { binding: "={{ $json.name }}" } }]);
  single.context.getInputConnectionData.mockResolvedValue({ ...dataTable("read"), invoke: () => "B" });
  const [tool] = await connectedTools(single.context, 0);
  expect(await tool?.execute({ id: 42 }, { signal: new AbortController().signal, callId: "read" })).toBe("B");
});

test.each([1.2, 1.3] as const)(
  "MCP %s selects per item alongside static Data Table settings and direct placeholders",
  async version => {
    const { context } = execution(0, inputs);
    context.getParentNodes.mockReturnValue([
      {
        ...table,
        parameters: {
          toolDescription: "=Read {{ $json.name }}",
          binding: "fixed",
          query,
          filters: { conditions: [{ value: "={{ $fromAI('field') }}" }] },
        },
      },
      { ...table, disabled: true, parameters: { binding: "={{ $json.name }}" } },
      {
        ...table,
        type: "@n8n/n8n-nodes-langchain.mcpClientTool",
        typeVersion: version,
        parameters: { includeTools: "={{ $json.tools }}" },
      },
    ]);
    context.getInputConnectionData.mockImplementation((_, index) => {
      const selected = mcp(version, "catalog", [index === 0 ? "read" : "list"]);
      return Promise.resolve([
        selected.tools.map(tool => ({ ...tool, invoke: () => index })),
        { ...dataTable("upsert"), invoke: ({ id }: { id: number }) => id },
      ]);
    });
    for (const index of [0, 1]) {
      const [remote, local] = await connectedTools(context, index);
      expect(remote?.name).toBe(index === 0 ? "catalog_read" : "catalog_list");
      const config = { signal: new AbortController().signal, callId: "test" };
      expect(await remote?.execute({ id: "item-10", status: null }, config)).toBe(index);
      expect(await local?.execute({ id: 42 }, config)).toBe(42);
    }
  },
);
