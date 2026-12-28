import type { HostTool, JsonObject, TaskCatalog, ToolSource } from "@quasit/core";

import type { Lease } from "../connections/lease.js";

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
  /** Only for a tool that declared it only reads. The tool's own claim, which nothing enforces. */
  readonly readOnly?: true;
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

/**
 * A tool as the engine registers it: a driver that is not a string is shown as `host`, and only a `foreign` tier and a
 * `readOnly` of `true` are kept.
 */
function hostEntry(tool: HostTool, kind: "host" | "connection"): ListedTool {
  const { name, description, input, output } = tool.contract;
  const driver = typeof tool.driver === "string" ? tool.driver : "host";
  const foreign = tool.schemaTier === "foreign" && { schemaTier: "foreign" as const };
  const readOnly = tool.readOnly === true && { readOnly: true as const };
  return { name, kind, driver, description, input, output, ...foreign, ...readOnly };
}

/**
 * Ask every source for its tools at once, each under its own deadline, as a run would register them: by source name,
 * what it listed, or undefined when it could not be asked. Also the sources that could not be asked and the listed
 * tools whose contract the engine cannot compile, both sorted. Once `signal` aborts, a source not yet answered counts
 * as one that could not be asked, and its listing is stopped.
 */
export async function sourceListing(sources: readonly ToolSource[], timeoutMs = listTimeoutMs, signal?: AbortSignal) {
  const lists = await Promise.all(sources.map(source => listed(source, timeoutMs, signal)));
  const tools = new Map(sources.map(({ name }, index) => [name, lists[index]]));
  const unreachable = sources.filter((_, index) => !lists[index]).map(({ name }) => name);
  unreachable.sort();
  const unusable = lists.flatMap(list => list ?? []).filter(tool => !usable(tool));
  return { tools, unreachable, unusable: unusable.map(({ contract }) => contract.name).sort() };
}

/**
 * List every callable a run started now could bind: the tasks of a fresh catalog snapshot, the server's own tools and
 * the tools each connection lists live, all connections at once and each under its own deadline, over the connections
 * `acquire` holds until the listing ends. No list is cached, and no tool, task or model is called. A catalog that
 * cannot be read rejects before any connection is asked.
 */
export function contractLister(
  catalog: TaskCatalog,
  tools: readonly HostTool[],
  acquire: () => Lease,
  timeoutMs = listTimeoutMs,
) {
  return async (): Promise<ContractList> => {
    const { tasks, commit } = await catalog.snapshot();
    const held = acquire();
    const listing = await sourceListing(held.sources, timeoutMs).finally(held.release);
    const entries: ListedTool[] = Array.from(tasks, ([name, { manifest }]) => {
      const { driver, description, input, output } = manifest;
      return { name, kind: "task", driver, description, input, output };
    });
    for (const tool of tools) {
      entries.push(hostEntry(tool, "host"));
    }
    const unusable = new Set(listing.unusable);
    for (const tool of [...listing.tools.values()].flatMap(list => list ?? [])) {
      if (!unusable.has(tool.contract.name)) {
        entries.push(hostEntry(tool, "connection"));
      }
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const { unreachable } = listing;
    return { tools: entries, unreachable, unusable: listing.unusable, ...(commit !== undefined && { commit }) };
  };
}
