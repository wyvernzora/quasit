import { onTestFinished } from "vitest";

import {
  createEngine,
  type EngineOptions,
  inMemoryCatalog,
  inMemoryRunStore,
  type RunEvent,
  type TaskDriver,
  type TaskRevision,
} from "@quasit/core";

import type { Handler } from "../test-run.js";

/** An engine over the tasks with the fake driver, recording every field, closed when the test ends. */
export function testEngine(
  tasks: TaskRevision[],
  handlers: Readonly<Record<string, Handler>>,
  options: Partial<EngineOptions> = {},
) {
  const opened: string[] = [];
  const fake: TaskDriver = {
    versions: [1],
    open: (_artifact, contract, invocation) => {
      opened.push(contract.name);
      const handle = handlers[contract.name] ?? (() => Promise.resolve({ ran: contract.name }));
      return Promise.resolve({ run: input => handle(invocation, input), dispose: () => Promise.resolve() });
    },
    close: () => Promise.resolve(),
  };
  const store = inMemoryRunStore();
  const engine = createEngine({
    tasks: inMemoryCatalog(tasks),
    drivers: { fake },
    policy: () => true,
    history: { store, canRead: () => true, capture: () => true },
    ...options,
  });
  onTestFinished(() => engine.close());
  /** The start of each call of the run, by the name of its target, in order. */
  async function starts(runId: string): Promise<(RunEvent & { type: "started" })[]> {
    const trace = await store.read(runId);
    return (trace?.events ?? []).filter((event): event is RunEvent & { type: "started" } => event.type === "started");
  }
  return { engine, opened, store, starts };
}
