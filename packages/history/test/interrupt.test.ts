import { access, appendFile, mkdtemp, readFile, readdir, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, onTestFinished } from "vitest";

import type { RunEvent } from "@quasit/core";
import { filesystemRunStore } from "@quasit/history";

import { workspace } from "./workspace.js";

const header = { runId: "run-1", task: "root", startedAt: 1 };
const start = {
  type: "started",
  at: 2,
  position: 0,
  invocationId: "root",
  name: "root",
  driver: "test",
} satisfies RunEvent;

it("marks a run left open by another instance exactly once without touching its trace", async () => {
  const { root, history, store } = await workspace();
  await store.create(header);
  await store.append(header.runId, start);
  const trace = join(history, header.runId, "trace.jsonl");
  const before = await readFile(trace);
  expect(await filesystemRunStore(root).interruptUnfinished()).toEqual([{ ...header, status: "interrupted" }]);
  expect(await filesystemRunStore(root).interruptUnfinished()).toEqual([]);
  expect(await readFile(trace)).toEqual(before);
  expect((await readdir(join(history, header.runId))).sort()).toEqual(["interrupted", "run.json", "trace.jsonl"]);
  expect(await filesystemRunStore(root).read(header.runId)).toEqual({
    ...header,
    status: "interrupted",
    events: [start],
  });
});

it("marks a run whose trace ends in an incomplete line", async () => {
  const { root, history, store } = await workspace();
  await store.create(header);
  await store.append(header.runId, start);
  await appendFile(join(history, header.runId, "trace.jsonl"), '{"type":"ended"');
  const fresh = filesystemRunStore(root);
  expect(await fresh.interruptUnfinished()).toEqual([{ ...header, status: "interrupted" }]);
  expect(await fresh.read(header.runId)).toEqual({
    ...header,
    status: "interrupted",
    events: [start],
    incompleteTail: true,
  });
});

it("rejects a symlinked run directory like readers do", async () => {
  const { root, history, store } = await workspace();
  await store.create(header);
  const outside = join(root, "outside");
  await rename(join(history, header.runId), outside);
  await symlink(outside, join(history, header.runId));
  await expect(filesystemRunStore(root).interruptUnfinished()).rejects.toThrow("Expected a history directory");
  expect((await readdir(outside)).sort()).toEqual(["run.json", "trace.jsonl"]);
});

it("never follows a pre-planted marker symlink and treats the run as already marked", async () => {
  const { root, history, store } = await workspace();
  await store.create(header);
  const outside = join(root, "outside");
  await symlink(outside, join(history, header.runId, "interrupted"));
  expect(await filesystemRunStore(root).interruptUnfinished()).toEqual([]);
  await expect(access(outside)).rejects.toMatchObject({ code: "ENOENT" });
});

it("marks nothing when a later run cannot be loaded", async () => {
  const { root, history, store } = await workspace();
  const ids = ["run-a", "run-b", "run-c", "run-d", "run-e", "run-f"];
  for (const runId of ids) await store.create({ ...header, runId });
  await appendFile(join(history, "run-f", "trace.jsonl"), "not json\n");
  // Only a corrupt run enumerated after a healthy one can strand a marker.
  expect((await readdir(history)).indexOf("run-f")).toBeGreaterThan(0);
  await expect(filesystemRunStore(root).interruptUnfinished()).rejects.toThrow();
  for (const runId of ids) expect(await readdir(join(history, runId))).not.toContain("interrupted");
  await rm(join(history, "run-f"), { recursive: true });
  const marked = await filesystemRunStore(root).interruptUnfinished();
  expect(marked).toHaveLength(5);
  for (const runId of ids.slice(0, 5)) expect(marked).toContainEqual({ ...header, runId, status: "interrupted" });
});

it("returns nothing and creates nothing without a history directory", async () => {
  const root = await mkdtemp(join(tmpdir(), "quasit-history-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  expect(await filesystemRunStore(root).interruptUnfinished()).toEqual([]);
  expect(await readdir(root)).toEqual([]);
});
