import { onTestFinished, vi } from "vitest";

import {
  createEngine,
  type EngineOptions,
  type HostTool,
  inMemoryCatalog,
  inMemoryRunStore,
  type Invocation,
  type JsonObject,
  type RunEvent,
  type TaskDriver,
  type TaskRevision,
  type ToolBinding,
} from "@quasit/core";

export const object = { type: "object" };

export function task(
  name: string,
  tools: ToolBinding[] = [],
  input: JsonObject = object,
  output: JsonObject = object,
): TaskRevision {
  return {
    revision: "r-" + name,
    manifest: { name, description: name, driver: "fake", input, output, tools },
    artifact: { version: 1, payload: {} },
  };
}

/** A host tool that answers what it was called with, counting its calls. */
export function counted(name: string, input: JsonObject = object, output: JsonObject = object) {
  const execute = vi.fn<HostTool["execute"]>(args => Promise.resolve({ from: name, args }));
  return { contract: { name, description: name, input, output }, execute };
}

export type Handler = (invocation: Invocation, input: JsonObject) => Promise<JsonObject>;

/** The root calls the alias its input names with the arguments it gives and answers `{ out }`. */
export const callThrough: Handler = async ({ call }, input) => ({
  out: await call(input.alias as string, input.args as JsonObject),
});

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
