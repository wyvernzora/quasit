import { onTestFinished } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { type TaskRuntime, type TaskRevision, type HostTool, createEngine, inMemoryCatalog } from "@quasit/core";

import { SUBMIT } from "../src/index.js";

import { config, outputSchema } from "./fixture.js";

export const payload = { ...config, instructions: "Classify the ticket topic.", reasoningEffort: "off" } as const;
export const input = {
  type: "object",
  properties: { message: { type: "string" } },
  required: ["message"],
  additionalProperties: false,
};
export const output = {
  type: "object",
  properties: { category: { type: "string", enum: ["order", "general"] } },
  required: ["category"],
  additionalProperties: false,
};
export const classifier = {
  revision: "v1",
  artifact: { version: 1, payload },
  manifest: { name: "classify", description: "Classify ticket", runtime: "inference", input, output },
};
export const reader = {
  name: "policy/read",
  description: "Read policy",
  input: outputSchema,
  output: { type: "object" },
};
export const lookup = { alias: "lookup", target: reader.name };
export const withLookup = {
  ...classifier,
  manifest: { ...classifier.manifest, tools: [lookup] },
};
export const query = { message: "Find order" };
export const answer = { category: "order" };
export const submit = () => message(call(SUBMIT, answer));
export const read = () => message(call(lookup.alias, { count: 1 }));

export function engineFor(inference: TaskRuntime, tasks: TaskRevision[] = [classifier], tools: HostTool[] = []) {
  const engine = createEngine({
    tasks: inMemoryCatalog(tasks),
    runtimes: { inference },
    tools,
    policy: (caller, binding) =>
      caller.manifest.name === "classify" && binding.alias === lookup.alias && binding.target === reader.name,
  });
  onTestFinished(() => engine.close());
  return engine;
}

export function meter(runtime: TaskRuntime, reserve: () => void): TaskRuntime {
  return {
    versions: runtime.versions,
    close: () => runtime.close(),
    open(artifact, contract, invocation) {
      return runtime.open(artifact, contract, {
        ...invocation,
        reserveModelRequest() {
          reserve();
          invocation.reserveModelRequest?.();
        },
      });
    },
  };
}
