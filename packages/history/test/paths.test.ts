import { link, mkdir, readFile, readdir, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { codes, createRunInspector, runReader, type RunEvent, type RunReader } from "@quasit/core";

import { workspace } from "./workspace.js";

const header = { runId: "run-1", task: "root", startedAt: 1 };
const end = { type: "ended", at: 2, status: "succeeded" } satisfies RunEvent;

async function list(reader: RunReader) {
  const summaries = [];
  for await (const summary of reader.list()) summaries.push(summary);
  return summaries;
}

it("keeps reads side-effect free and rejects paths before creating history", async () => {
  const { root, store } = await workspace();
  expect(await list(store)).toEqual([]);
  expect(await store.read("missing")).toBeUndefined();
  for (const runId of ["", ".", "..", "../escape", "a/b", "a\\b", "C:escape", join(root, "absolute"), "bad\0"]) {
    await expect(store.create({ ...header, runId })).rejects.toThrow();
    expect(await store.read(runId)).toBeUndefined();
    await expect(store.append(runId, end)).rejects.toThrow();
  }
  expect(await readdir(root)).toEqual([]);
});

it("reports impossible IDs as absent through the scoped reader without touching an unsafe root", async () => {
  const { root, history, store } = await workspace();
  await symlink(root, history);
  const reader = runReader(store, () => true);
  const inspector = createRunInspector(reader);
  for (const id of ["a.b", "../x", "雪", "x".repeat(256)]) {
    expect(await reader.read(id)).toBeUndefined();
    expect(await inspector.tree(id)).toBeUndefined();
    await expect(store.create({ ...header, runId: id })).rejects.toThrow("Invalid run ID");
    await expect(store.append(id, end)).rejects.toThrow();
  }
  await expect(reader.read(header.runId)).rejects.toMatchObject({ code: codes.unavailable });
});

it("skips stray directories but reports corruption under a valid 255-byte ID", async () => {
  const { history, store } = await workspace();
  const runId = "a".repeat(255);
  await store.create({ ...header, runId });
  await store.append(runId, end);
  const reader = runReader(store, () => true);
  const stray = join(history, "notes.old");
  await mkdir(stray);
  await writeFile(join(stray, "run.json"), "{");
  const summary = { ...header, runId, status: "succeeded" };
  expect(await list(reader)).toEqual([summary]);
  expect(await reader.read(runId)).toEqual({ ...summary, events: [end] });
  await writeFile(join(history, runId, "run.json"), "{");
  await expect(list(reader)).rejects.toMatchObject({ code: codes.unavailable });
  await expect(reader.read(runId)).rejects.toMatchObject({ code: codes.unavailable });
});

it("ignores unpublished reservations without allowing reuse", async () => {
  const { history, store } = await workspace();
  const path = join(history, header.runId);
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "run.tmp"), "{");
  expect(await list(store)).toEqual([]);
  expect(await store.read(header.runId)).toBeUndefined();
  await expect(store.create(header)).rejects.toThrow();
});

it.each(["history", "run", "run.json", "trace.jsonl"])("never follows a symlink replacing %s", async target => {
  const { root, history, store } = await workspace();
  await store.create(header);
  const path = join(history, header.runId);
  const outside = join(root, "outside");
  const inside = target === "history" ? history : target === "run" ? path : join(path, target);
  await rename(inside, outside);
  await symlink(outside, inside);
  await expect(store.read(header.runId)).rejects.toThrow();
  await expect(list(store)).rejects.toThrow();
  if (target === "history") {
    await expect(store.create({ ...header, runId: "other" })).rejects.toThrow();
    expect(await readdir(outside)).toEqual([header.runId]);
  }
  if (target === "run.json") return;
  await expect(store.append(header.runId, end)).rejects.toThrow();
  const trace =
    target === "history"
      ? join(outside, header.runId, "trace.jsonl")
      : target === "run"
        ? join(outside, "trace.jsonl")
        : outside;
  expect(await readFile(trace, "utf8")).toBe("");
});

it("rejects linked or replaced traces and stops queued writes on failure", async () => {
  const { root, history, store } = await workspace();
  await store.create(header);
  const path = join(history, header.runId, "trace.jsonl");
  const copy = join(root, "copy");
  await link(path, copy);
  await expect(store.read(header.runId)).rejects.toThrow();
  await rename(path, join(root, "old"));
  await writeFile(path, "");
  const results = await Promise.allSettled([store.append(header.runId, end), store.append(header.runId, end)]);
  expect(results.map(result => result.status)).toEqual(["rejected", "rejected"]);
  expect(await readFile(path, "utf8")).toBe("");
  expect(await readFile(copy, "utf8")).toBe("");
});
