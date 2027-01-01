import { type HostTool, sourceTools, type ToolSource } from "@quasit/core";

import type { Edge } from "../admission/graph.js";
import type { SourcePin } from "../frames/kinds.js";

import { type Reach, reaching } from "./reach.js";
import { firstRefusal, settingUp } from "./sending/handoff.js";
import { holdWhenReady } from "./sending/hold.js";
import { endsRun } from "./sending/recheck.js";
import { within } from "./sending/scope.js";
import { refuseStoppedCall, type StopConditions } from "./sending/stop-check.js";

/** What a held source lists now, as a run may bind it. Rejects when any tool of it is amiss. */
export async function listTools(source: ToolSource, signal: AbortSignal): Promise<ReadonlyMap<string, HostTool>> {
  // Nothing but this call of the driver follows the last look at a call's time.
  const listed = await source.list(signal);
  return sourceTools(source.name, listed);
}

export interface Asking {
  readonly reach: Reach;
  /** The bindings of the run that the source is asked for. */
  readonly edges: readonly Edge[];
  /** What ends the asking, also when the process was too busy for a signal to abort. */
  readonly stops: StopConditions;
  /** Gets each request, which settles once its source has, however late, and its connection is released. */
  readonly late: Set<Promise<unknown>>;
}

/**
 * The tools of the connection that the run was admitted with, or nothing when it is another, fails or is late. Rejects
 * if a message to the source was refused for what is no fault of the source, such as another owner of the run.
 */
export async function askSource(pin: SourcePin, { reach, edges, stops, late }: Asking) {
  if (pin.identity === null) {
    return undefined;
  }
  const asking = { ...reaching(reach, pin), edges, stops };
  const hold = await holdWhenReady(asking).catch(() => undefined);
  if (!hold || isOver(stops)) {
    hold?.release();
    return undefined;
  }
  const refusals = firstRefusal();
  const scope = { connection: pin.name, setUp: settingUp(asking, hold, refusals) };
  const listing = within(scope, () => listTools(hold.source, stops.signal)).finally(hold.release);
  late.add(listing);
  // The error of a source can carry a URL or a credential.
  const tools = await Promise.race([listing, whenAborted(stops.signal)]).catch(() => undefined);
  const refusal = refusals.refusal();
  // Before the time, which a check that failed can have used up.
  if (refusal && endsRun(refusal.error)) {
    throw refusal.error;
  }
  return !isOver(stops) && hold.isCurrent() ? tools : undefined;
}

function isOver(stops: StopConditions) {
  try {
    refuseStoppedCall(stops);
    return false;
  } catch {
    return true;
  }
}

const whenAborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    const stop = () => {
      reject(new Error("Stopped"));
    };
    signal.addEventListener("abort", stop, { once: true });
  });
