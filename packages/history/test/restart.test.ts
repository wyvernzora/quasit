import { execFile } from "node:child_process";
import { appendFile, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, it } from "vitest";

import type { CellRevision, RunSummary, RunTrace } from "@quasit/core";

import { workspace } from "./workspace.js";

function cell(name: string): CellRevision {
  const schema = { type: "object" };
  const tools = name === "root" ? [{ alias: "next", target: "child" }] : [];
  return {
    revision: name + "-v1",
    manifest: { name, runtime: "test", description: name, input: schema, output: schema, tools },
    artifact: { version: 1, payload: { source: "private code" } },
  };
}

async function run(cwd: string, script: string) {
  const { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, script)], { cwd });
  return stdout;
}

it("reads nested successes, failures and interrupted work after process exit and source removal", async () => {
  const { root, history, store } = await workspace();
  const source = join(root, "source.json");
  await writeFile(source, JSON.stringify([cell("root"), cell("child")]));
  await run(root, "record.ts");
  await unlink(source);
  const ids = await readdir(history);
  expect(ids).toHaveLength(3);

  const summaries = [];
  for await (const summary of store.list()) summaries.push(summary);
  const interrupted = summaries.find(summary => summary.status === "interrupted");
  if (!interrupted) throw new Error("Missing interrupted run");
  const trace = join(history, interrupted.runId, "trace.jsonl");
  const before = await store.read(interrupted.runId);
  expect(before?.events.map(event => event.type)).toEqual(["started", "started"]);
  expect(before?.incompleteTail).toBeUndefined();
  const partial = Buffer.from('{"type":"finished","output":"' + "a".repeat(8200) + "雪").subarray(0, -1);
  await appendFile(trace, partial);
  const original = await readFile(trace);

  const inspected = JSON.parse(await run(root, "inspect.ts")) as { summaries: RunSummary[]; traces: RunTrace[] };
  expect(inspected.summaries).toEqual(expect.arrayContaining(summaries));
  expect(inspected.summaries).toHaveLength(3);
  expect(inspected.traces.find(item => item.runId === interrupted.runId)).toEqual({ ...before, incompleteTail: true });
  for (const status of ["succeeded", "failed"]) {
    const result = inspected.traces.find(item => item.status === status);
    if (!result) throw new Error("Missing " + status);
    const first = result.events[0];
    if (first?.type !== "started") throw new Error("Missing root call");
    expect(result.events).toMatchObject([
      { type: "started", name: "root", revision: "root-v1", input: { redacted: true } },
      { type: "started", name: "child", parentId: first.invocationId, input: { redacted: true } },
      { type: "finished", status },
      { type: "finished", status },
      { type: "ended", status },
    ]);
    expect(inspected.summaries).toContainEqual({
      runId: result.runId,
      cell: "root",
      startedAt: result.startedAt,
      status,
    });
    const bytes = await readFile(join(history, result.runId, "trace.jsonl"), "utf8");
    expect(bytes).toBe(result.events.map(event => JSON.stringify(event) + "\n").join(""));
    expect(bytes).not.toContain("private");
  }
  expect(await readFile(trace)).toEqual(original);
  expect(await readdir(history)).toEqual(ids);
  expect(await run(root, "inspect.ts").then(text => JSON.parse(text) as unknown)).toEqual(inspected);
});
