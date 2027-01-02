import { isDeepStrictEqual } from "node:util";

import { codes, type HostTool, namespace, QuasitError, type ToolPolicy, type ToolTarget } from "@quasit/core";

import type { IdentifiedLease } from "../../connections/offer.js";
import type { Grant, StoredTool, Terms } from "../frames/kinds.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";

import { type Edge, edgesOf, type Graph } from "./graph.js";

/** What the server has when it admits a run. None of it comes from whoever asks for the run. */
export interface TermsHost {
  readonly tools: readonly DescribedTool[];
  readonly policy: ToolPolicy;
  readonly connections: Pick<IdentifiedLease, "identity">;
}

export type DescribedTool = Omit<HostTool, "execute">;

/** All of a tool but what executes it, in one form for equal tools. */
export function storedTool({ contract, driver = "host", schemaTier = "strict", readOnly }: DescribedTool): StoredTool {
  const { name, description, input, output } = structuredClone(contract);
  return {
    contract: { name, description, input, output },
    driver,
    schemaTier,
    ...(readOnly === true && { readOnly }),
  };
}

/** Whether a tool makes the same calls as the recorded one. Only the texts that describe it may differ. */
export const makesSameCalls = (tool: DescribedTool, recorded: StoredTool) =>
  isDeepStrictEqual(withoutDescriptions(storedTool(tool)), withoutDescriptions(recorded));

/** Keywords that hold values, in which a `description` is data. */
const valued = new Set(["const", "enum", "default", "examples"]);

/** Keywords that hold schemas, or lists, by names that their author chose, which can be those of keywords. */
const naming = new Set(
  "properties patternProperties $defs definitions dependencies dependentSchemas dependentRequired".split(" "),
);

/** A tool, or a schema of it, without each `description` that is a text. Nothing that is there by a name is left out. */
function withoutDescriptions(part: unknown, isNaming = false): unknown {
  if (Array.isArray(part)) {
    return part.map(item => withoutDescriptions(item));
  }
  if (typeof part !== "object" || part === null) {
    return part;
  }
  const kept = Object.entries(part).filter(
    ([key, value]) => isNaming || key !== "description" || typeof value !== "string",
  );
  return Object.fromEntries(
    kept.map(([key, value]) => {
      const isValue = !isNaming && valued.has(key);
      return [key, isValue ? value : withoutDescriptions(value, !isNaming && naming.has(key))];
    }),
  );
}

/** What the policy answers now for one binding of what it was found to lead to. */
export function decide(policy: ToolPolicy, { caller, binding }: Edge, target: ToolTarget): Grant {
  const { alias } = binding;
  const answer: unknown = policy(caller, structuredClone(binding), structuredClone(target));
  return { callerRevision: caller.revision, alias, target: binding.target, allowed: answer === true };
}

/** What the run may use, as the server has it now. What a source has is not known before the run asks it. */
export function currentTerms(
  graph: Graph,
  { tools, policy, connections }: TermsHost,
  state: Terms["state"] = "server",
): Terms {
  const registry = toolsByName(tools);
  const { hosts, resolved, unresolved } = edgesOf(graph, name => registry.has(name));
  const targetOf = (name: string): ToolTarget => {
    const tool = registry.get(name);
    return tool ? { kind: "host", contract: tool.contract } : taskTarget(graph, name);
  };
  // A name beside the host's own tools is one they lack, and no connection's.
  const own = new Set(Array.from(registry.keys(), namespace));
  const identityOf = (name: string) => (own.has(name) ? null : connections.identity(name));
  return {
    state,
    hosts: hosts.flatMap(name => registry.get(name) ?? []),
    grants: resolved.map(edge => decide(policy, edge, targetOf(edge.binding.target))),
    sources: namespacesOf(unresolved).map(name => ({ name, identity: identityOf(name) })),
  };
}

function toolsByName(tools: readonly DescribedTool[]) {
  const registry = new Map(tools.map(tool => [tool.contract.name, storedTool(tool)]));
  if (registry.size !== tools.length) {
    throw new QuasitError(codes.invalid, "Duplicate host tool");
  }
  return registry;
}

function taskTarget({ tasks }: Graph, target: string): ToolTarget {
  const task = tasks.get(target);
  if (!task) {
    throw new QuasitError(codes.internal, "Unresolved target: " + target);
  }
  const { name, description, input, output } = task.manifest;
  return { kind: "task", revision: task.revision, contract: { name, description, input, output } };
}

/** The sources that the targets would be of, each once. */
export const namespacesOf = (edges: readonly Edge[]) => [
  ...new Set(edges.flatMap(({ binding }) => namespace(binding.target) ?? [])),
];

/** What the run's bindings lead to when the host's own tools are those of the terms, whatever it has now. */
export function edgesUnder(graph: Graph, { hosts }: Terms) {
  const stored = new Set(hosts.map(({ contract }) => contract.name));
  return edgesOf(graph, name => stored.has(name));
}

/** The namespaces of the host's own tools in the terms. Core refuses a source of such a name. */
export const ownNamespaces = ({ hosts }: Terms) => new Set(hosts.map(({ contract }) => namespace(contract.name)));

/** Refuse terms that are not those of this graph: each binding that leads somewhere has its own decision, and no other. */
export function refuseOtherTerms(graph: Graph, terms: Terms) {
  const { hosts, grants, sources } = terms;
  const stored = hosts.map(({ contract }) => contract.name);
  const pinned = sources.map(({ name }) => name);
  const own = ownNamespaces(terms);
  const isOwnPinned = sources.some(({ name, identity }) => identity !== null && own.has(name));
  const { hosts: named, resolved, unresolved } = edgesUnder(graph, terms);
  const expected = [named, resolved.map(edgeKey), namespacesOf(unresolved)];
  if (isOwnPinned || !isDeepStrictEqual([stored, grants.map(grantKey), pinned], expected)) {
    throw new RecordRefusal(refusalCodes.invalid, "the terms are of other tasks");
  }
}

export const edgeKey = ({ caller, binding }: Edge) => [caller.revision, binding.alias, binding.target];
export const grantKey = ({ callerRevision, alias, target }: Grant) => [callerRevision, alias, target];
