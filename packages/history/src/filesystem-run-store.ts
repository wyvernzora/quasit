import { constants, type Stats } from "node:fs";
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { RunEvent, RunStore, RunSummary } from "@quasit/core";

import { appendLine, directory, markInterrupted, readHeader, reserve, validRunId, withFile } from "./files.js";
import { checkedHeader, parseEvent, parseHeader, readTrace } from "./format.js";

interface Writer {
  identity: Stats;
  tail: Promise<void>;
}

/** Store redacted engine events under workspace/history. Only the creating instance may append. */
export function filesystemRunStore(workspace = process.cwd()): RunStore {
  const root = resolve(workspace, "history");
  const writers = new Map<string, Writer>();

  async function load(runId: string, events?: RunEvent[]) {
    if (!validRunId(runId)) return;
    const path = join(root, runId);
    if (!(await directory(root)) || !(await directory(path))) return;
    const bytes = await readHeader(path);
    if (!bytes) return;
    const header = parseHeader(bytes, runId);
    const running = writers.has(runId);
    const trace = await withFile(join(path, "trace.jsonl"), constants.O_RDONLY, file => readTrace(file, events));
    const status: RunSummary["status"] = trace.outcome ?? (running ? "running" : "interrupted");
    return { summary: { ...header, status }, incompleteTail: trace.incompleteTail };
  }

  return {
    async create(input) {
      const header = checkedHeader(input);
      const identity = await reserve(root, header);
      writers.set(header.runId, { identity, tail: Promise.resolve() });
    },
    async append(runId, event) {
      const writer = writers.get(runId);
      if (!writer) throw new Error("Run is missing or sealed");
      // Serialize before yielding to snapshot caller-owned data and preserve submission order.
      const line = JSON.stringify(event) + "\n";
      const terminal = parseEvent(line).type === "ended";
      writer.tail = writer.tail.then(async () => {
        if (writers.get(runId) !== writer) throw new Error("Run is sealed");
        try {
          await appendLine(root, runId, writer.identity, line);
        } catch (error) {
          writers.delete(runId);
          throw error;
        }
        if (terminal) writers.delete(runId);
      });
      await writer.tail;
    },
    async *list() {
      if (!(await directory(root))) return;
      for (const entry of await readdir(root, { withFileTypes: true })) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
        const run = await load(entry.name);
        if (run) yield run.summary;
      }
    },
    async read(runId) {
      const events: RunEvent[] = [];
      const run = await load(runId, events);
      if (run) return { ...run.summary, events, ...(run.incompleteTail && { incompleteTail: true }) };
      return undefined;
    },
    async interruptUnfinished() {
      const marked: RunSummary[] = [];
      if (!(await directory(root))) return marked;
      // Load every run before marking any, so a run that cannot be loaded leaves no marker behind.
      const unfinished: RunSummary[] = [];
      for (const entry of await readdir(root, { withFileTypes: true })) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
        const run = await load(entry.name);
        if (run?.summary.status === "running" || run?.summary.status === "interrupted") unfinished.push(run.summary);
      }
      for (const summary of unfinished) {
        const created = await markInterrupted(root, summary.runId);
        writers.delete(summary.runId);
        if (created) marked.push({ ...summary, status: "interrupted" });
      }
      return marked;
    },
  };
}
