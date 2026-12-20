import { onTestFinished } from "vitest";

import {
  createEngine,
  inMemoryCatalog,
  type TaskLimits,
  type TaskManifest,
  type TaskRevision,
  type HostTool,
} from "@quasit/core";
import { createTypeScriptRuntime } from "@quasit/sandbox";

export const lookup = { alias: "read", target: "store/get" };
export const schema = {
  type: "object",
  properties: { id: { type: "integer" } },
  required: ["id"],
  additionalProperties: false,
};
export const contract = { name: lookup.target, description: "Read an item", input: schema, output: schema };

export function task(name: string, source: string, options: Partial<TaskManifest> = {}): TaskRevision {
  const object = { type: "object" };
  return {
    revision: "v1",
    manifest: { name, runtime: "typescript", description: name, input: object, output: object, ...options },
    artifact: { version: 1, payload: { source } },
  };
}

export function engineFor(
  revisions: TaskRevision[],
  tools: HostTool[] = [],
  typescript = createTypeScriptRuntime(),
  limits: Partial<TaskLimits> = {},
) {
  const engine = createEngine({
    tasks: inMemoryCatalog(revisions),
    limits,
    runtimes: { typescript },
    policy: () => true,
    tools,
  });
  onTestFinished(() => engine.close());
  return engine;
}
