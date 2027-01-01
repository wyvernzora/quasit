import type { HostTool, TaskLimits, ToolPolicy } from "@quasit/core";

import { type Edge, edgesInto, type Graph } from "../admission/graph.js";
import { overlongCall } from "../admission/names.js";
import { decide, edgesUnder, storedTool } from "../admission/terms.js";
import type { Fence } from "../cancellation/attempts.js";
import { unlessRequested } from "../cancellation/undecided.js";
import type { Listing, SourcePin, Terms } from "../frames/kinds.js";
import { refuseOver, type RunClock, timeOver } from "../host/clock.js";
import { stopsRun } from "../library.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";
import type { Park } from "../workflow.js";

import { askSource } from "./ask.js";
import type { Reach } from "./reach.js";

/** The longest that all sources together may take to list their tools. The checks of the owner are not under it. */
const longestMs = 30_000;

export interface Discovering {
  readonly graph: Graph;
  readonly terms: Terms;
  /** The host's ceilings. */
  readonly limits: Pick<TaskLimits, "maxDepth">;
  /** How the sources are asked. Without it none is, and each is unavailable. */
  readonly reach: Reach | undefined;
  readonly policy: ToolPolicy;
  /**
   * Rejects when another execution owns the run, somebody asked for it to be cancelled, its time is over or the signal
   * aborts.
   */
  readonly checkOwner: (signal: AbortSignal) => Promise<void>;
  /** What is left of the run's time. */
  readonly clock: RunClock;
  /** Gets each request to a source, which can go on after the time that the sources have. */
  readonly late: Set<Promise<unknown>>;
  /** Ends a discovery that the close cut off, once each such request has settled. */
  readonly park: Park;
  /** What each action of the run has to pass. */
  readonly fence: Fence;
  /** Aborts when something else than the close ends the attempt, by whose reason the discovery then rejects. */
  readonly stopping: AbortSignal;
}

/**
 * Ask each source of the run's terms for its tools, once, and decide what the run may use of them. A source that fails,
 * is late or is no longer the connection that the run was admitted with is unavailable. Anything else that goes wrong is
 * no answer of a source, and rejects, as does the end of the run's own time. Once `closing` aborts this never settles,
 * since whatever it came to would be stored as the run's, and by then holds nothing or waits for what it asked. A run
 * with a private state asks no source, whose server would hear of it, and has each as unavailable.
 *
 * Once somebody has asked for the run to be cancelled no source is asked any more. That fails nothing until it is
 * decided what comes of the run, by whose reason this then rejects, or until the run's time is over.
 */
export async function discover(discovering: Discovering, closing: AbortSignal): Promise<readonly Listing[]> {
  const { clock, fence, stopping } = discovering;
  const over = new AbortController();
  const callOff = clock.onEnd(() => {
    over.abort(timeOver());
  });
  try {
    const ending = AbortSignal.any([closing, stopping]);
    const undecided = AbortSignal.any([ending, over.signal]);
    const listing = await unlessRequested(fence, undecided, () => listAll(discovering, ending));
    if (!closing.aborted) {
      // The policy and the names of the tools have been asked for since the owner was.
      refuseOver(clock);
      return listing;
    }
  } catch (error) {
    if (stopsRun(error)) {
      throw error;
    }
    if (!closing.aborted) {
      // A record that is refused stays why the run ends, as it does once the run's tasks have begun.
      if (!(error instanceof RecordRefusal)) {
        refuseOver(clock);
      }
      throw error;
    }
  } finally {
    callOff();
  }
  await Promise.allSettled(discovering.late);
  return discovering.park();
}

async function listAll(discovering: Discovering, ending: AbortSignal) {
  const { graph, terms, reach, late, checkOwner, fence } = discovering;
  if (terms.sources.length === 0) {
    return [];
  }
  if (terms.state === "private" || !reach) {
    // Core binds stand-ins for what a test run needs of them, which its plan answers or refuses.
    return listingsOf(discovering, []);
  }
  await checkOwner(ending);
  const { end, stops } = timeFor(discovering, ending);
  const { unresolved } = edgesUnder(graph, terms);
  const ask = (pin: SourcePin) => askSource(pin, { reach, edges: edgesInto(pin.name, unresolved), stops, late });
  try {
    const found = await Promise.all(terms.sources.map(ask));
    // First, since a source that was given up for these reasons is not unavailable.
    ending.throwIfAborted();
    fence.refuse();
    // Again, since another execution may own the run by now.
    await checkOwner(ending);
    return listingsOf(discovering, found);
  } finally {
    // Also once one of them has rejected, or the run would wait for the others.
    end();
  }
}

/** Stops when the time that the sources may take is over, the attempt ends or `end` is called. */
function timeFor({ clock, fence }: Pick<Discovering, "clock" | "fence">, ending: AbortSignal) {
  const time = clock.within(longestMs);
  const expiry = new AbortController();
  const callOff = time.onEnd(() => {
    expiry.abort();
  });
  const end = () => {
    callOff();
    expiry.abort();
  };
  const signal = AbortSignal.any([ending, expiry.signal]);
  return { stops: { signal, closing: ending, clock: time, refuseStopped: () => undefined, fence }, end };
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
