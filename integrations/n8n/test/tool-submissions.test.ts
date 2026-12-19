import { expect, test, vi } from "vitest";

import { scriptedSubmissions } from "../../../packages/runtime/test/scripted-submissions.js";

import { execution } from "./execution-fixture.js";
import { data } from "./fixture.js";
import { langchain, parserNode, realParser } from "./parser-fixture.js";
import { dataTable } from "./tool-fixture.js";

const schema = {
  type: "object",
  properties: { label: { type: "string", maxLength: 1 } },
  required: ["label"],
  additionalProperties: false,
};
const upsert = { name: "Data_Table", args: { id: 7 } };
const valid = { label: "x" };

test("rejects mixed batches before invoking a connected action, then accepts a clean submission", async () => {
  const server = await scriptedSubmissions(data.token, [[upsert, { name: "submit_response", args: valid }], valid]);
  const { context, run } = execution(server.port, [{}], {
    model: server.model,
    prompt: "submit",
    outputMode: "schema",
    outputSchema: JSON.stringify(schema),
  });
  const invoke = vi.fn(() => true);
  context.getInputConnectionData.mockResolvedValue({ ...dataTable("upsert"), invoke });
  const [items] = await run();
  expect(items?.[0]).toMatchObject({ json: { output: valid, usage: { complete: true } }, pairedItem: { item: 0 } });
  expect(invoke).not.toHaveBeenCalled();
  expect(server.stats()).toMatchObject({ active: 0, opened: 1, closed: 1, retries: { batch: 1 } });
  expect(server.calls()).toBe(2);
});

test.skipIf(!langchain).each(["success", "cancel", "timeout"])(
  "real parser repair after a connected write never replays it on %s",
  async outcome => {
    // Ajv accepts one code point. The host parser counts two UTF-16 units and starts repair.
    const server = await scriptedSubmissions(data.token, [[upsert], { label: "📦" }, valid]);
    const raw = parserNode(schema);
    const parser = { ...raw, parameters: { ...raw.parameters, autoFix: true } };
    const table = {
      name: "Table",
      type: "n8n-nodes-base.dataTableTool",
      typeVersion: 1.1,
      disabled: false,
      parameters: { key: "={{ $fromAI('id', ``, 'number') }}" },
    };
    const started = Promise.withResolvers<AbortSignal>();
    const late = Promise.withResolvers<unknown>();
    const result = {
      text: JSON.stringify({ output: valid }),
      usage_metadata: { input_tokens: 13, output_tokens: 4, total_tokens: 17 },
    };
    const repair = vi.fn((_: unknown, { signal }: { signal: AbortSignal }) => {
      started.resolve(signal);
      return outcome === "success" ? result : late.promise;
    });
    const host = await realParser(parser, repair);
    const { context, run, controller } = execution(server.port, [{}, {}], {
      model: server.model,
      prompt: "upsert once",
      outputMode: "parser",
      options: { timeoutSeconds: outcome === "timeout" ? 1 : 120 },
    });
    const writes: number[] = [];
    context.getParentNodes.mockImplementation((_, options) =>
      options?.connectionType === "ai_tool" ? [table] : [parser],
    );
    context.getInputConnectionData.mockImplementation((type, index) =>
      Promise.resolve(type === "ai_tool" ? [{ ...dataTable("upsert"), invoke: () => writes.push(index) }] : host),
    );
    const job = run();
    if (outcome === "success") {
      const [items] = await job;
      expect(items?.map(item => item.json.output)).toEqual([valid, valid]);
      expect(items?.map(item => item.pairedItem)).toEqual([{ item: 0 }, { item: 1 }]);
      expect(items?.map(item => item.json.repairUsage)).toEqual([
        { complete: true, inputTokens: 13, outputTokens: 4, totalTokens: 17 },
        undefined,
      ]);
      for (const item of items ?? []) expect(item.json.usage).toMatchObject({ complete: true });
      expect(context.getInputConnectionData.mock.calls).toEqual([
        ["ai_outputParser", 0],
        ["ai_tool", 0],
        ["ai_outputParser", 1],
        ["ai_tool", 1],
      ]);
    } else {
      const signal = await started.promise;
      if (outcome === "cancel") controller.abort();
      await expect(job).rejects.toThrow(outcome === "cancel" ? "canceled" : "timed out");
      expect(signal.aborted).toBe(true);
      late.resolve(result);
      await late.promise;
    }
    expect(repair).toHaveBeenCalledOnce();
    expect(writes).toEqual([0]);
    expect(server.calls()).toBe(outcome === "success" ? 3 : 2);
    expect(server.stats().active).toBe(0);
  },
);
