import { hostRegistry } from "../bind/tools.js";
import { codes, QuasitError } from "../errors.js";
import type { HostTool } from "../invocation/interface.js";

/** A named origin of host tools that the engine asks once per run. */
export interface ToolSource {
  /** One path segment, for example "tickets-api". Its tools are named "<name>/<tool>". */
  readonly name: string;
  /** Called at most once per run whose graph names one of its tools. Nothing is cached between runs. */
  list(signal: AbortSignal): Promise<readonly HostTool[]>;
}

export type SourceRegistry = ReadonlyMap<string, ToolSource["list"]>;

/** The source whose namespace contains a tool name, if the name has a segment after it. */
export function namespace(name: string) {
  const slash = name.indexOf("/");
  return slash > 0 && slash < name.length - 1 ? name.slice(0, slash) : undefined;
}

/**
 * The tools a source listed, by name, as a run registers them. Throws when one is invalid or repeated or is named outside
 * the source's namespace, which a run that asks the source treats as the whole source failing.
 */
export function sourceTools(source: string, tools: readonly HostTool[]): ReadonlyMap<string, HostTool> {
  const hosts = hostRegistry(tools);
  for (const name of hosts.keys()) {
    if (namespace(name) !== source) {
      throw new QuasitError(codes.invalid, "Tool outside its source's namespace: " + name);
    }
  }
  return hosts;
}

/** Namespaces never overlap each other or a static tool, so a run's merged tools cannot collide. */
export function toolRegistry(tools: readonly HostTool[], sources: readonly ToolSource[]) {
  const hosts = hostRegistry(tools);
  const lists = new Map<string, ToolSource["list"]>();
  for (const source of sources) {
    const { name } = source;
    if (typeof name !== "string" || !/^[^/]+$/.test(name) || lists.has(name) || typeof source.list !== "function") {
      throw new QuasitError(codes.invalid, "Invalid or duplicate tool source: " + name);
    }
    lists.set(name, source.list.bind(source));
  }
  for (const name of hosts.keys()) {
    const owner = namespace(name);
    if (owner !== undefined && lists.has(owner)) {
      throw new QuasitError(codes.invalid, "Host tool inside a source namespace: " + name);
    }
  }
  return { hosts, sources: lists };
}
