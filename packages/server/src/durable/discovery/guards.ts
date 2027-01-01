import { isDeepStrictEqual } from "node:util";

import type { HostTool, JsonObject, ToolPolicy } from "@quasit/core";

import { UnknownCommitError } from "../../store/lock/decision.js";
import type { Edge } from "../admission/graph.js";
import { decide, type DescribedTool, storedTool } from "../admission/terms.js";
import type { Fence } from "../cancellation/attempts.js";
import { CancellationRequestedError } from "../cancellation/requested.js";
import { OwnerLostError } from "../changes/owner.js";
import type { StoredTool, Terms } from "../frames/kinds.js";
import type { Stop } from "../host/attempt.js";
import { refuseOver, type RunClock } from "../host/clock.js";
import { LostAnswerError } from "../interruption/lost-answer.js";
import { stopsRun } from "../library.js";

import { PollSupersededError } from "./sending/hold.js";
import { endsRun } from "./sending/recheck.js";
import { unavailable } from "./sources.js";

/** What each call of an attempt at a run is checked by. */
export interface Guards {
  readonly terms: Terms;
  readonly policy: ToolPolicy;
  /**
   * Rejects when another execution owns the run, somebody asked for it to be cancelled, its time is over or the signal
   * aborts, which is that of the call.
   */
  readonly checkOwner: (signal: AbortSignal) => Promise<void>;
  /** What is left of the run's time. */
  readonly clock: RunClock;
  readonly stop: Stop;
  /** What each action of the run has to pass. */
  readonly fence: Fence;
}

export interface Call extends Edge {
  readonly recorded: StoredTool;
  readonly input: JsonObject;
  readonly signal: AbortSignal;
  /** Throws once the task that calls was stopped or its own time is over, also before `signal` tells. */
  readonly refuseStopped: () => void;
  /** Where the call is in its run. */
  readonly path?: string | undefined;
}

/**
 * Refuse a call that the policy does not grant to its binding now, whatever was recorded. One that throws grants
 * nothing. What it threw is not told to the task, which would record it.
 */
export function refuseRevoked({ policy }: Pick<Guards, "policy">, call: Edge & Pick<Call, "recorded">) {
  let isGranted = false;
  try {
    isGranted = decide(policy, call, { kind: "host", contract: call.recorded.contract }).allowed;
  } catch {
    // Refused below.
  }
  if (!isGranted) {
    throw unavailable();
  }
}

/**
 * Refuse a call that nobody waits for any more, or once the time of its run or of the task that makes it is over. It
 * comes right before anything goes out for the call, since a policy or a connection can take time or close the runs, and
 * the gate of the run can close at any time. A task whose own time is over ends alone, so this does not stop the run.
 */
export function refuseEnded({ clock, fence }: Guards, { signal, refuseStopped }: Call) {
  signal.throwIfAborted();
  fence.refuse();
  refuseOver(clock);
  refuseStopped();
}

type Owned = Pick<Guards, "checkOwner" | "stop">;

/** Refuse a tool that is not in all what was recorded. */
export function refuseOther(tool: DescribedTool, recorded: StoredTool) {
  if (!isDeepStrictEqual(storedTool(tool), recorded)) {
    throw unavailable();
  }
}

/** Execute the tool if it is what was recorded and the call may still begin. Nothing is awaited before that. */
export function execute(guards: Guards, call: Call, tool: HostTool | undefined) {
  const { recorded, input, signal } = call;
  if (!tool) {
    throw unavailable();
  }
  refuseOther(tool, recorded);
  refuseEnded(guards, call);
  return tool.execute(input, signal);
}

/**
 * Core would keep what a tool throws as the call's outcome, so a run that may have another owner is stopped as well. One
 * that was only asked to be cancelled goes on, without this call, and so does one whose call has ended before it is told.
 */
export async function stayOwner({ checkOwner, stop }: Owned, { signal }: Pick<Call, "signal">) {
  try {
    await checkOwner(signal);
  } catch (error) {
    const isUntold = signal.aborted && !stopsRun(error);
    if (!isUntold && !(error instanceof CancellationRequestedError)) {
      stop(error);
    }
    throw error;
  }
}

const stopping = [PollSupersededError, UnknownCommitError, LostAnswerError];

/**
 * Throws the error, and stops a run that may have another owner, could not be checked or may have acted unknown to it,
 * and a poll that is to be decided anew.
 */
export async function stopIfLost(run: Owned, call: Pick<Call, "signal">, error: unknown): Promise<never> {
  if (error instanceof OwnerLostError) {
    // The library says which of its errors this is.
    await stayOwner(run, call).catch((reason: unknown) => {
      // A check that ended with the call says nothing of the run.
      if (call.signal.aborted) {
        run.stop(error);
      }
      throw reason;
    });
  }
  if (endsRun(error) || stopping.some(Stopping => error instanceof Stopping)) {
    run.stop(error);
  }
  throw error;
}
