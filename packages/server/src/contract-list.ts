import type { HostTool, JsonObject, TaskCatalog, ToolSource } from "@quasit/core";

import { listed, listTimeoutMs, usable } from "./source-listing.js";

/** One callable, under the name a manifest's `target` gives. */
export interface ListedTool {
  readonly name: string;
  readonly kind: "task" | "host" | "connection";
  /** A task's driver, or for a tool what a trace shows as its driver. */
  readonly driver: string;
  readonly description: string;
  readonly input: JsonObject;
  readonly output: JsonObject;
  /** Only for a tool whose schemas the engine compiles as a third party's. */
  readonly schemaTier?: "foreign";
}

export interface ContractList {
  /** Sorted by name. */
  readonly tools: readonly ListedTool[];
  /** The connections whose tools could not be listed, sorted. */
  readonly unreachable: readonly string[];
  /** The tools a connection listed whose contract the engine cannot compile, sorted. A run that binds one fails. */
  readonly unusable: readonly string[];
  /** The commit the tasks were read at, only when the catalog reads one. */
  readonly commit?: string;
}

/** A tool as the engine registers it: a driver that is not a string is shown as `host`, and only `foreign` is kept. */
function hostEntry(tool: HostTool, kind: "host" | "connection"): ListedTool {
  const { name, description, input, output } = tool.contract;
  const driver = typeof tool.driver === "string" ? tool.driver : "host";
  const foreign = tool.schemaTier === "foreign" && { schemaTier: "foreign" as const };
  return { name, kind, driver, description, input, output, ...foreign };
}

/**
 * List every callable a run started now could bind: the tasks of a fresh catalog snapshot, the server's own tools and
 * the tools each connection lists live, all connections at once and each under its own deadline. No list is cached, and
 * no tool, task or model is called. A catalog that cannot be read rejects before any connection is asked.
 */
export function contractLister(
  catalog: TaskCatalog,
  tools: readonly HostTool[],
  sources: readonly ToolSource[],
  timeoutMs = listTimeoutMs,
) {
  return async (): Promise<ContractList> => {
    const { tasks, commit } = await catalog.snapshot();
    const lists = await Promise.all(sources.map(source => listed(source, timeoutMs)));
    const entries: ListedTool[] = Array.from(tasks, ([name, { manifest }]) => {
      const { driver, description, input, output } = manifest;
      return { name, kind: "task", driver, description, input, output };
    });
    for (const tool of tools) entries.push(hostEntry(tool, "host"));
    const unusable: string[] = [];
    for (const tool of lists.flatMap(list => list ?? []))
      if (usable(tool)) entries.push(hostEntry(tool, "connection"));
      else unusable.push(tool.contract.name);
    unusable.sort();
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const unreachable = sources.filter((_, index) => !lists[index]).map(({ name }) => name);
    unreachable.sort();
    return { tools: entries, unreachable, unusable, ...(commit !== undefined && { commit }) };
  };
}
