import type { HostTool, TaskLimits, ToolPolicy } from "@quasit/core";

import type { ConnectionHolder } from "../../connections/holder.js";
import { type Edge, edgesInto, type Graph } from "../admission/graph.js";
import { overlongCall } from "../admission/names.js";
import { decide, edgesUnder, storedTool } from "../admission/terms.js";
import type { Listing, Terms } from "../frames/kinds.js";
import { stopsRun } from "../library.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";
import { type Clock, systemClock } from "../start-up/launches.js";
import { stayPending } from "../workflow.js";

import { askSource } from "./ask.js";

/** The longest that all sources together may take to list their tools. The checks of the owner are not under it. */
const longestMs = 30_000;

export interface Discovering {
  readonly graph: Graph;
  readonly terms: Terms;
  /** The host's ceilings. The root's manifest can lower its timeout. */
  readonly limits: Pick<TaskLimits, "timeoutMs" | "maxDepth">;
  readonly connections: Pick<ConnectionHolder, "acquire">;
  readonly policy: ToolPolicy;
  /** Rejects when another execution owns the run. */
  readonly checkOwner: () => Promise<void>;
  /** Anything but the system's is for tests. */
  readonly clock?: Clock;
}

/**
 * Ask each source of the run's terms for its tools, once, and decide what the run may use of them. A source that fails,
 * is late or is no longer the connection that the run was admitted with is unavailable. Anything else that goes wrong is
 * no answer of a source, and rejects. A check of the owner is waited for as long as it takes. Once `closing` aborts this
 * never settles, since whatever it came to would be stored as the run's, and by then holds nothing or waits for what it
 * asked.
 */
export async function discover(discovering: Discovering, closing: AbortSignal): Promise<readonly Listing[]> {
  const asked = new Set<Promise<unknown>>();
  try {
    const listing = await listAll(discovering, asked, closing);
    if (!closing.aborted) {
      return listing;
    }
  } catch (error) {
    if (!closing.aborted || stopsRun(error)) {
      throw error;
    }
  }
  await Promise.allSettled(asked);
  return stayPending();
}

async function listAll(discovering: Discovering, asked: Set<Promise<unknown>>, closing: AbortSignal) {
  const { terms, connections, checkOwner } = discovering;
  if (terms.sources.length === 0) {
    return [];
  }
  const { stop, expireIfOver, clear } = timeFor(discovering, closing);
  try {
    await checkOwner();
    // The timer is late when the process was busy while the time ended.
    expireIfOver();
    const found = await Promise.all(terms.sources.map(pin => askSource(pin, { connections, stop, asked })));
    // Again, since another execution may own the run by now.
    await checkOwner();
    return listingsOf(discovering, found);
  } finally {
    clear();
  }
}

/** Aborts `stop` when the time that the sources may take is over, or the runs close. */
function timeFor({ graph, limits, clock = systemClock }: Discovering, closing: AbortSignal) {
  const own = graph.reached[0]?.manifest.limits?.timeoutMs ?? Infinity;
  const timeoutMs = Math.min(longestMs, limits.timeoutMs, own);
  const expiry = new AbortController();
  const endsAt = clock.now() + timeoutMs;
  const expire = () => {
    expiry.abort();
  };
  const expireIfOver = () => {
    // Without any time it is over whatever the clock says, also one that was set back.
    if (timeoutMs === 0 || clock.now() >= endsAt) {
      expire();
    }
  };
  const clear = clock.after(timeoutMs, expire);
  return { stop: AbortSignal.any([closing, expiry.signal]), expireIfOver, clear };
}

type Tools = ReadonlyMap<string, HostTool>;

function listingsOf({ graph, terms, limits, policy }: Discovering, found: readonly (Tools | undefined)[]) {
  const { unresolved } = edgesUnder(graph, terms);
  const listing = terms.sources.map(({ name }, index): Listing => {
    const tools = found[index];
    return tools ? listed(name, tools, edgesInto(name, unresolved), policy) : { name, status: "unavailable" };
  });
  refuseLongNames({ graph, terms, limits }, listing);
  return listing;
}

/** What the run binds of a source's tools, in the source's order. One that the source lacks is just not there. */
function listed(name: string, tools: Tools, edges: readonly Edge[], policy: ToolPolicy): Listing {
  const targets = new Set(edges.map(({ binding }) => binding.target));
  const kept = [...tools.values()].filter(({ contract }) => targets.has(contract.name));
  const grants = edges.flatMap(edge => {
    const tool = tools.get(edge.binding.target);
    return tool ? decide(policy, edge, { kind: "host", contract: tool.contract }) : [];
  });
  return { name, status: "listed", tools: kept.map(storedTool), grants };
}

/** As on admission, now that the drivers of the sources' tools are known. */
function refuseLongNames(
  { graph, terms, limits }: Pick<Discovering, "graph" | "terms" | "limits">,
  listing: readonly Listing[],
) {
  const listed = listing.flatMap(source => (source.status === "listed" ? source.tools : []));
  const drivers = new Map([...terms.hosts, ...listed].map(({ contract, driver }) => [contract.name, driver]));
  // A tool that was not listed can still be answered in a test run, and is then recorded as the host's own.
  if (overlongCall(graph, limits.maxDepth, target => drivers.get(target) ?? "host")) {
    throw new RecordRefusal(refusalCodes.tooLarge, "the path and the names of a call");
  }
}
