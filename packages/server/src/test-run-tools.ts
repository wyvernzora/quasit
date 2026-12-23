import {
  type Engine,
  type HostTool,
  inMemoryKeyValueStore,
  inMemoryLeaseStore,
  type InvokeOptions,
} from "@quasit/core";

import { keyValueTools } from "./key-value-tools.js";
import { leaseTools } from "./lease-tools.js";

/**
 * The lease and key-value tools of one test run, over stores created for it alone and dropped with it, so nothing a
 * test run claims or writes is the server's and nothing the server holds is visible to it.
 */
const testRunTools = (): HostTool[] => [...leaseTools(inMemoryLeaseStore()), ...keyValueTools(inMemoryKeyValueStore())];

/** Give a test run its own tools before any other tools its options name. Any other run's options pass unchanged. */
function own(options: InvokeOptions | undefined): InvokeOptions | undefined {
  const test = options?.test;
  if (!options || test === undefined) return options;
  const tools = [...testRunTools(), ...(options.tools ?? [])];
  // The engine reads the other options through this one, wherever the caller defined them.
  return Object.create(options, { test: { value: test }, tools: { value: tools } }) as InvokeOptions;
}

/** The engine every way the server starts a run goes through, so each test run has its own leases and entries. */
export function testRunEngine(engine: Engine): Engine {
  return {
    runs: engine.runs,
    invoke: (name, input, options) => engine.invoke(name, input, own(options)),
    start: (name, input, options) => engine.start(name, input, own(options)),
    close: options => engine.close(options),
  };
}
