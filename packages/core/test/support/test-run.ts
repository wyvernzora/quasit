import { vi } from "vitest";

import type { HostTool, Invocation, JsonObject, TaskRevision, ToolBinding } from "@quasit/core";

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
