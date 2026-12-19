import { expect, test, vi } from "vitest";

import type { JsonObject } from "@quasit/client";

import { Quasit } from "../src/index.js";
import { connectedTools } from "../src/tools/callbacks.js";

import { endpoint, execution } from "./execution-fixture.js";
import { dataTable, mcp } from "./tool-fixture.js";

test("registers an optional multi-provider input and rejects invalid connections before a session opens", async () => {
  expect(new Quasit().description.inputs).toContainEqual({ type: "ai_tool", displayName: "Tools", required: false });
  const server = await endpoint(() => Promise.reject(new Error("unexpected")));
  const { run, context } = execution(server.port, [{ name: "one" }, { name: "two" }, { name: "three" }]);
  context.continueOnFail = () => true;
  const write = vi.fn();
  const tool = { ...dataTable("update"), invoke: write };
  context.getInputConnectionData
    .mockResolvedValueOnce([tool, tool])
    .mockResolvedValueOnce(dataTable("incomplete"))
    .mockResolvedValueOnce({ ...tool, schema: { type: "object", properties: { id: { format: "email" } } } });
  const [items] = await run();
  expect(items?.map(item => item.json.error)).toEqual([
    expect.stringContaining("Duplicate"),
    expect.stringContaining("no supported callback"),
    expect.stringContaining("/properties/id/format"),
  ]);
  expect(server.open).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

test("MCP reads, a single in-memory Data Table upsert and a read preserve JSON and verbatim text", async () => {
  const replies: unknown[] = [];
  const server = await endpoint(async ({ call }) => {
    replies.push(await call("catalog_read", { id: "item-7", status: null }));
    replies.push(await call("Data_Table", { id: 7 }));
    replies.push(await call("read_row", { id: 7 }));
    return { type: "text", text: "done" };
  });
  const { run, context } = execution(server.port, [{ name: "one" }]);
  const rows = new Map<number, string>();
  const [read] = mcp(1.3, "catalog", ["read"]).tools;
  const invoke = vi.fn((args: JsonObject) => ({ content: [{ type: "text", text: args.id }], count: 1 }));
  const func = vi.fn(({ id }: { id: number }) => {
    rows.set(id, "saved");
    return [{ id, updated: true }];
  });
  const call = vi.fn(({ id }: { id: number }) => JSON.stringify([{ value: rows.get(id) }]));
  const fallback = vi.fn();
  context.getInputConnectionData.mockResolvedValue([
    { tools: [{ ...read, invoke, call: fallback }] },
    { ...dataTable("upsert"), func },
    { ...dataTable("read"), name: "read_row", call, func: fallback },
  ]);
  await expect(run()).resolves.toEqual([[{ json: { output: "done" }, pairedItem: { item: 0 } }]]);
  expect(replies).toEqual([
    { content: [{ type: "text", text: "item-7" }], count: 1 },
    [{ id: 7, updated: true }],
    '[{"value":"saved"}]',
  ]);
  const signal: unknown = expect.any(AbortSignal);
  expect(func).toHaveBeenCalledExactlyOnceWith({ id: 7 }, undefined, { signal });
  expect(call).toHaveBeenCalledExactlyOnceWith({ id: 7 }, { signal });
  expect(invoke).toHaveBeenCalledExactlyOnceWith({ id: "item-7", status: null }, { signal });
  expect(fallback).not.toHaveBeenCalled();
});

test("sanitizes provider exceptions, explicit MCP failures and invalid output without replaying or falling back", async () => {
  const server = await endpoint(async ({ call }) => {
    const text = await call("Data_Table", { id: 1 });
    if (typeof text !== "string") throw new Error("Expected text");
    return { type: "text", text };
  });
  const { run, context } = execution(server.port, [
    { name: "one" },
    { name: "two" },
    { name: "three" },
    { name: "four" },
  ]);
  context.continueOnFail = () => true;
  const invoke = vi
    .fn()
    .mockRejectedValueOnce(new Error("private credential"))
    .mockResolvedValueOnce({ isError: true, content: "secret" })
    .mockResolvedValueOnce({ value: Infinity })
    .mockResolvedValueOnce("ok");
  const call = vi.fn();
  context.getInputConnectionData.mockResolvedValue({ ...dataTable("lookup"), invoke, call });
  const [items] = await run();
  expect(items?.slice(0, 3)).toEqual(
    [0, 1, 2].map(item => ({
      json: { error: "Connected tool failed. Its outcome may be unknown." },
      pairedItem: { item },
    })),
  );
  expect(items?.[3]).toEqual({ json: { output: "ok" }, pairedItem: { item: 3 } });
  expect(invoke).toHaveBeenCalledTimes(4);
  expect(call).not.toHaveBeenCalled();
});

test("local validation and turn cancellation guard even raw callbacks against untrusted requests and late replies", async () => {
  const deferred = Promise.withResolvers<string>();
  const func = vi.fn(() => deferred.promise);
  const { context } = execution(0, []);
  context.getInputConnectionData.mockResolvedValue({ ...dataTable("update"), func });
  const [tool] = await connectedTools(context, 0);
  if (!tool) throw new Error("Missing tool");
  const controller = new AbortController();
  const config = { signal: controller.signal, callId: "sample" };
  for (const args of [{ id: "1" }, { id: 1, extra: "oops" }, {}])
    await expect(tool.execute(args, config)).rejects.toThrow("Connected tool failed");
  expect(func).not.toHaveBeenCalled();
  const late = tool.execute({ id: 2 }, config);
  controller.abort();
  deferred.resolve("stale");
  await expect(late).rejects.toThrow("Connected tool failed");
  await expect(tool.execute({ id: 3 }, config)).rejects.toThrow("Connected tool failed");
  expect(func).toHaveBeenCalledOnce();
});

test("distinguishes a record's status from a failed LangChain tool message", async () => {
  const { context } = execution(0, []);
  const record = { id: 7, status: "error" };
  const invoke = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockResolvedValueOnce({ type: "tool", tool_call_id: "id", status: "error", content: "secret" });
  context.getInputConnectionData.mockResolvedValue({ ...dataTable("lookup"), invoke });
  const [tool] = await connectedTools(context, 0);
  if (!tool) throw new Error("Missing tool");
  const signal = new AbortController().signal;
  await expect(tool.execute({ id: 7 }, { signal, callId: "read" })).resolves.toEqual(record);
  await expect(tool.execute({ id: 8 }, { signal, callId: "fail" })).rejects.toThrow(
    new Error("Connected tool failed. Its outcome may be unknown."),
  );
});

test("distinguishes a locally rejected argument from an uncertain tool outcome", async () => {
  const server = await endpoint(async ({ call }) => {
    await call("Data_Table", { id: "7" });
    return { type: "text", text: "unexpected" };
  });
  const { run, context } = execution(server.port, [{ name: "one" }]);
  const invoke = vi.fn();
  context.getInputConnectionData.mockResolvedValue({ ...dataTable("upsert"), invoke });
  await expect(run()).rejects.toThrow("Tool request rejected before any connected tool ran.");
  expect(invoke).not.toHaveBeenCalled();
});
