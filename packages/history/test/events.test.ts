import { appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import type { RunEvent } from "@quasit/core";

import { workspace } from "./workspace.js";

const header = { runId: "run-1", cell: "root", startedAt: 1 };
const call = { at: 2, invocationId: "root" };
const start = { ...call, type: "started", position: 0, name: "root", runtime: "test" } satisfies RunEvent;
const finish = { ...call, type: "finished", status: "succeeded" } satisfies RunEvent;

it.each([
  null,
  { type: "unknown", at: 1 },
  { ...start, at: "2" },
  { ...start, invocationId: undefined },
  { ...start, name: undefined },
  { ...start, position: undefined },
  { ...start, position: -1 },
  { ...start, runtime: false },
  { ...start, input: { redacted: true, value: "hidden" } },
  { ...finish, invocationId: null },
  { ...finish, status: undefined },
  { ...finish, status: "running" },
  { ...finish, usage: { complete: true } },
  { ...finish, usage: { complete: false, input: -1 } },
  { ...finish, usage: { complete: false, reasoning: 0.5 } },
  { ...finish, usage: { complete: false, cacheWrite1h: Number.MAX_SAFE_INTEGER + 1 } },
  { ...finish, output: { value: null, redactedPaths: ["key"] } },
  { ...call, type: "retry" },
  { ...call, type: "message", message: { role: "user", text: 1 } },
  { ...call, type: "message", message: { role: "tool", name: "lookup", text: "ok", isError: false } },
  { ...call, type: "message", message: { role: "assistant", stopReason: "stop", content: [{ type: "thinking" }] } },
  {
    ...call,
    type: "message",
    message: {
      role: "assistant",
      stopReason: "stop",
      content: [{ type: "toolCall", id: "id", name: "lookup", arguments: [] }],
    },
  },
  { at: 2, type: "retry", reason: "provider" },
  { at: 2, type: "ended" },
  { at: 2, type: "ended", status: "interrupted" },
])("rejects a malformed event only once committed by LF: %j", async event => {
  const { history, store } = await workspace();
  await store.create(header);
  const path = join(history, header.runId, "trace.jsonl");
  await writeFile(path, JSON.stringify(start) + "\n" + JSON.stringify(event));
  expect(await store.read(header.runId)).toMatchObject({ events: [start], incompleteTail: true });
  await appendFile(path, "\n");
  await expect(store.read(header.runId)).rejects.toThrow("Invalid trace event");
  await expect(store.list()[Symbol.asyncIterator]().next()).rejects.toThrow("Invalid trace event");
});

it("rejects any complete event after a terminal outcome", async () => {
  const { store, history } = await workspace();
  await store.create(header);
  await store.append(header.runId, { type: "ended", at: 3, status: "succeeded" });
  await appendFile(join(history, header.runId, "trace.jsonl"), JSON.stringify(start) + "\n");
  await expect(store.read(header.runId)).rejects.toThrow("Event after terminal outcome");
});

it("preserves explicit nulls, redaction paths and partial usage", async () => {
  const { store } = await workspace();
  await store.create(header);
  const event: RunEvent = {
    ...finish,
    output: { value: { key: null }, redactedPaths: [["key"]] },
    usage: { complete: false, output: 3 },
  };
  const retry = { ...call, type: "retry", reason: "provider" } satisfies RunEvent;
  await store.append(header.runId, retry);
  await store.append(header.runId, event);
  expect((await store.read(header.runId))?.events).toEqual([retry, event]);
});

it("keeps a malformed call marker and subsequent terminal failure on disk", async () => {
  const { store } = await workspace();
  await store.create(header);
  const events: RunEvent[] = [
    start,
    {
      ...call,
      type: "message",
      message: {
        role: "assistant",
        stopReason: "error",
        content: [{ type: "toolCall", id: "partial", name: "lookup", arguments: {}, malformed: true }],
      },
    },
    { ...finish, status: "failed", error: "provider" },
    { type: "ended", at: 7, status: "failed", error: "provider" },
  ];
  for (const event of events) await store.append(header.runId, event);
  expect(await store.read(header.runId)).toMatchObject({ status: "failed", events });
});
