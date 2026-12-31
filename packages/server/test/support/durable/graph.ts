import { createHash } from "node:crypto";

import type { HostTool, TaskManifest, TaskRevision, ToolBinding } from "@quasit/core";

import type { LocalTools } from "../../../dist/engine/tools/local.js";

const object = { type: "object" };

/** A TypeScript task with a revision of its own, which binds each of `tools`: a binding, or a target and its alias. */
export function taskOf(
  name: string,
  tools: readonly (string | ToolBinding)[] = [],
  given: Partial<TaskManifest> = {},
): TaskRevision {
  const bindings = tools.map(tool => (typeof tool === "string" ? { alias: aliasOf(tool), target: tool } : tool));
  const manifest = { name, description: name, driver: "typescript", input: object, output: object, ...given };
  return {
    revision: createHash("sha256").update(name).digest("hex"),
    manifest: { ...manifest, tools: bindings },
    artifact: { version: 1, payload: {} },
  };
}

const aliasOf = (target: string) => target.replaceAll(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);

/** The tasks as a run of the first one reaches them, all of them in this order. */
export const graphOf = (...reached: TaskRevision[]) => ({
  reached,
  tasks: new Map(reached.map(task => [task.manifest.name, task])),
});

/** The registration of a server whose own tools are these, all of which only read. */
export const readingOnly = (tools: readonly HostTool[]): LocalTools =>
  new Map(tools.map(({ contract }) => [contract.name, "read"]));

/** What such a server admits a run with. */
export const owning = (...tools: HostTool[]) => ({ tools, registered: readingOnly(tools) });

/** A tool that answers with its own name and its input. */
export function toolOf(name: string, given: Partial<HostTool> = {}): HostTool {
  return {
    contract: { name, description: name, input: { ...object }, output: { ...object } },
    execute: input => Promise.resolve({ from: name, input }),
    ...given,
  };
}
