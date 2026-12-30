import { AssertionError } from "node:assert";
import { setTimeout } from "node:timers/promises";

import { onTestFinished } from "vitest";

import {
  evaluateRun,
  type HostTool,
  inMemoryCatalog,
  type Journal,
  type JournalStep,
  type TaskRevision,
} from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

/** Its index among the records is its position. */
export interface JournalRecord {
  readonly name: string;
  /** The body as JSON text. */
  readonly body: string;
}

/** The deadline that ends a task which gets no reply. Starting a worker takes some tens of milliseconds of it. */
const timeoutMs = 3000;
/** Fails the test before the runner's own five seconds do. */
const boundMs = 4000;

function memoryJournal(records: JournalRecord[]): Journal {
  return {
    saved: new Map(records.map(({ name }, position) => [position, { ...(JSON.parse(name) as JournalStep), name }])),
    name: step => JSON.stringify(step),
    async record(position, name, _step, write) {
      const at = Date.now();
      const { body } = (records[position] ??= { name, body: JSON.stringify({ ...(await write(at)), at }) });
      return JSON.parse(body) as Awaited<ReturnType<typeof write>> & { at: number };
    },
  };
}

/** Evaluate the task `root` against a journal that holds `saved`. `records` has those and what this evaluation adds. */
export async function evaluate(tasks: TaskRevision[], tools: HostTool[], saved: readonly JournalRecord[] = []) {
  const typescript = createTypeScriptDriver();
  onTestFinished(() => typescript.close());
  const records = [...saved];
  const host = {
    tasks: inMemoryCatalog(tasks),
    drivers: { typescript },
    tools,
    policy: () => true,
    limits: { timeoutMs },
  };
  const { result } = evaluateRun(host, { task: "root", input: {} }, memoryJournal(records));
  const late = setTimeout(boundMs, undefined, { ref: false }).then(() => {
    throw new AssertionError({ message: "The evaluation is still pending" });
  });
  return { output: await Promise.race([result, late]), records };
}

/** What a journal holds, by position: `<kind> <path>`. */
export function outline(records: readonly JournalRecord[]) {
  return records.map(({ name }) => {
    const { kind, path } = JSON.parse(name) as { kind: string; path: string };
    return `${kind} ${path}`;
  });
}
