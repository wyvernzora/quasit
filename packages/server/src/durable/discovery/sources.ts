import { isDeepStrictEqual } from "node:util";

import { type EvaluationHost, type HostTool, ToolError, type ToolSource } from "@quasit/core";

import type { LocalTools } from "../../engine/tools/local.js";
import { approvalContract } from "../../engine/tools/wait.js";
import { edgesInto, type Graph } from "../admission/graph.js";
import { edgeKey, edgesUnder, grantKey, ownNamespaces, refuseOtherTerms } from "../admission/terms.js";
import type { Listing, StoredTool, Terms } from "../frames/kinds.js";
import { recordedPolicy } from "../host/policy.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";

/** What a call gets whose tool is not what it was, or may not be used any more. It says no more than that. */
export const unavailable = () => new ToolError("Tool unavailable or no longer permitted");

/**
 * What a run binds, from its records alone, so that it binds the same however often it is taken up. It asks no source
 * and no policy, and its tools cannot be run. Refuses records that do not belong to these tasks or to each other.
 */
export function recordedTools(
  graph: Graph,
  terms: Terms,
  listing: readonly Listing[],
  registered?: LocalTools,
): Required<Pick<EvaluationHost, "tools" | "sources" | "policy">> {
  refuseOtherTerms(graph, terms);
  refuseOtherListing(graph, terms, listing);
  // One beside the host's own tools has none, and core would refuse the run for its name.
  const own = ownNamespaces(terms);
  const bound = listing.filter(({ name }) => !own.has(name));
  const listed = bound.filter(source => source.status === "listed");
  const lost = bound.filter(source => source.status === "unavailable");
  const grants = [...terms.grants, ...listed.flatMap(source => source.grants)];
  const hosts = terms.hosts.map(({ contract }) => contract.name);
  return {
    tools: terms.hosts.map(ownTool),
    sources: bound.map(recordedSource),
    policy: recordedPolicy({ grants, hosts, lost }, registered),
  };
}

const recordedTool = (tool: StoredTool): HostTool => ({ ...tool, execute: () => Promise.reject(unavailable()) });

/** Only the server's own tool asks a person, and not one of a connection that has its name. */
const ownTool = (tool: StoredTool): HostTool => ({
  ...recordedTool(tool),
  ...(tool.contract.name === approvalContract.name && { asksPerson: true as const }),
});

const recordedSource = (source: Listing): ToolSource => ({
  name: source.name,
  list: () =>
    source.status === "listed"
      ? Promise.resolve(source.tools.map(recordedTool))
      : Promise.reject(new Error("The source was unavailable")),
});

/** Refuse a listing that is not of these terms: every source once, with a decision for each binding of what it listed. */
function refuseOtherListing(graph: Graph, terms: Terms, listing: readonly Listing[]) {
  const { unresolved } = edgesUnder(graph, terms);
  const isOfTerms = (source: Listing, index: number) => {
    const pin = terms.sources[index];
    if (source.name !== pin?.name) {
      return false;
    }
    if (source.status === "unavailable") {
      return true;
    }
    const edges = edgesInto(source.name, unresolved);
    const names = source.tools.map(({ contract }) => contract.name);
    const decided = edges.filter(({ binding }) => names.includes(binding.target));
    const isBound = (name: string) => decided.some(({ binding }) => binding.target === name);
    return (
      pin.identity !== null &&
      names.every(isBound) &&
      isDeepStrictEqual(source.grants.map(grantKey), decided.map(edgeKey))
    );
  };
  if (listing.length !== terms.sources.length || !listing.every(isOfTerms)) {
    throw new RecordRefusal(refusalCodes.invalid, "the listing is of other terms");
  }
}
