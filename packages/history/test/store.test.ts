import { appendFile, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import type { RunEvent } from "@quasit/core";
import { filesystemRunStore } from "@quasit/history";

import { runStoreContract } from "../../../test/contracts/run-store.js";

import { workspace } from "./workspace.js";

runStoreContract(async () => (await workspace()).store);

const header = { runId: "run-1", cell: "root", startedAt: 1 };
const end = { type: "ended", at: 3, status: "cancelled" } satisfies RunEvent;
const retry = { type: "retry", at: 2, invocationId: "root", reason: "provider" } satisfies RunEvent;

it("rejects invalid headers before reserving the ID or affecting discovery", async () => {
  const { history, store } = await workspace();
  const existing = { ...header, runId: "existing" };
  await store.create(existing);
  for (const fields of [{ startedAt: NaN }, { startedAt: Infinity }, { cell: null }]) {
    await expect(store.create({ ...header, ...fields } as typeof header)).rejects.toThrow("Invalid run header");
  }
  expect(await readdir(history)).toEqual([existing.runId]);
  const summaries = [];
  for await (const summary of store.list()) summaries.push(summary);
  expect(summaries).toEqual([{ ...existing, status: "running" }]);
  await store.create(header);
  expect(await store.read(header.runId)).toMatchObject(header);
});

it("rejects malformed event data before touching the trace or stopping later writes", async () => {
  const { history, store } = await workspace();
  await store.create(header);
  await store.append(header.runId, retry);
  const path = join(history, header.runId, "trace.jsonl");
  const original = await readFile(path);
  const bad = { type: "finished", at: 2, invocationId: "root" } as RunEvent;
  await expect(store.append(header.runId, bad)).rejects.toThrow("Invalid trace event");
  const disguised = { ...end, toJSON: () => bad };
  await expect(store.append(header.runId, disguised)).rejects.toThrow("Invalid trace event");
  expect(await readFile(path)).toEqual(original);
  await store.append(header.runId, end);
  expect(await store.read(header.runId)).toEqual({ ...header, events: [retry, end], status: "cancelled" });
  const summaries = [];
  for await (const summary of store.list()) summaries.push(summary);
  expect(summaries).toEqual([{ ...header, status: "cancelled" }]);
});

it("seals only on the exact serialized event and calls toJSON once per write", async () => {
  const { store } = await workspace();
  await store.create(header);
  let calls = 0;
  const next = () => (++calls === 1 ? retry : end);
  const first = { ...end, toJSON: next };
  const last = { ...retry, toJSON: next };
  await store.append(header.runId, first);
  await store.append(header.runId, last);
  await expect(store.append(header.runId, retry)).rejects.toThrow();
  expect(calls).toBe(2);
  expect(await store.read(header.runId)).toEqual({ ...header, events: [retry, end], status: "cancelled" });
});

it("reserves an ID across stores, snapshots the header and seals queued appends", async () => {
  const { root, history, store } = await workspace();
  const another = filesystemRunStore(root);
  const input = { ...header, events: ["private"] };
  const creating = store.create(input);
  input.cell = "changed";
  await creating;
  const path = join(history, header.runId);
  expect((await readdir(path)).sort()).toEqual(["run.json", "trace.jsonl"]);
  expect(JSON.parse(await readFile(join(path, "run.json"), "utf8"))).toEqual({ version: 1, ...header });
  await expect(another.create(header)).rejects.toThrow();
  await expect(another.append(header.runId, end)).rejects.toThrow();
  const results = await Promise.allSettled([store.append(header.runId, end), store.append(header.runId, end)]);
  expect(results.map(result => result.status)).toEqual(["fulfilled", "rejected"]);
  expect(await another.read(header.runId)).toEqual({ ...header, events: [end], status: "cancelled" });
});

it("preserves a complete terminal record before a partial tail and never appends across a gap", async () => {
  const { root, store, history } = await workspace();
  await store.create(header);
  const retry = { type: "retry", reason: "a".repeat(8192), at: 2, invocationId: "root" } satisfies RunEvent;
  await store.append(header.runId, retry);
  const path = join(history, header.runId, "trace.jsonl");
  await appendFile(path, JSON.stringify(end));
  await expect(store.append(header.runId, end)).rejects.toThrow();
  expect(await store.read(header.runId)).toEqual({
    ...header,
    events: [retry],
    status: "interrupted",
    incompleteTail: true,
  });
  await appendFile(path, "\n" + "x".repeat(4095));
  const reopened = filesystemRunStore(root);
  expect(await reopened.read(header.runId)).toEqual({
    ...header,
    events: [retry, end],
    status: "cancelled",
    incompleteTail: true,
  });
  const summaries = [];
  for await (const summary of reopened.list()) summaries.push(summary);
  expect(summaries).toEqual([{ ...header, status: "cancelled" }]);
});

it("rejects unsupported headers, mismatched identities and malformed complete records", async () => {
  const { history, store } = await workspace();
  await store.create(header);
  const path = join(history, header.runId);
  const file = join(path, "run.json");
  for (const fields of [{ version: 2 }, { runId: "wrong" }]) {
    await writeFile(file, JSON.stringify({ ...header, version: 1, ...fields }));
    await expect(store.read(header.runId)).rejects.toThrow("Invalid run header");
  }
  await writeFile(file, JSON.stringify({ ...header, version: 1 }));
  await appendFile(join(path, "trace.jsonl"), '{"type":\n');
  await expect(store.read(header.runId)).rejects.toThrow();
});
