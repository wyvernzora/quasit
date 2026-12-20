import { onTestFinished } from "vitest";

import {
  createEngine,
  inMemoryCatalog,
  type CellLimits,
  type CellManifest,
  type CellRevision,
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

export function cell(name: string, source: string, options: Partial<CellManifest> = {}): CellRevision {
  const object = { type: "object" };
  return {
    revision: "v1",
    manifest: { name, runtime: "typescript", description: name, input: object, output: object, ...options },
    artifact: { version: 1, payload: { source } },
  };
}

export function engineFor(
  revisions: CellRevision[],
  tools: HostTool[] = [],
  typescript = createTypeScriptRuntime(),
  limits: Partial<CellLimits> = {},
) {
  const engine = createEngine({
    cells: inMemoryCatalog(revisions),
    limits,
    runtimes: { typescript },
    policy: () => true,
    tools,
  });
  onTestFinished(() => engine.close());
  return engine;
}
