import { link, mkdir, readFile, readdir, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import type { RunEvent, RunReader } from "@quasit/core";

import { workspace } from "./workspace.js";

const header = { runId: "run-1", cell: "root", startedAt: 1 };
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
    await expect(store.read(runId)).rejects.toThrow();
    await expect(store.append(runId, end)).rejects.toThrow();
  }
  expect(await readdir(root)).toEqual([]);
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
  if (target === "run") expect(await list(store)).toEqual([]);
  else await expect(list(store)).rejects.toThrow();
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
