import { Error as LibraryError } from "@dbos-inc/dbos-sdk";

import type { CancellationIntent } from "../../store/cancellation/store.js";

import type { CloseGate } from "./gate.js";
import { CancellationRequestedError } from "./requested.js";

/** Somebody asked for the run to be cancelled and that is what ended it. The library takes it for its own. */
export class ConfirmedCancellationError extends LibraryError.DBOSWorkflowCancelledError {
  override name = "ConfirmedCancellationError";
}

/** What an attempt has to pass before each action. */
export interface Fence {
  readonly isClosed: () => boolean;
  /** Throws once no action may begin any more. It is to be called right before one, with nothing awaited between. */
  readonly refuse: () => void;
  /** For whoever finds the request in the database before the gate was closed for it. */
  readonly close: () => void;
  /**
   * Aborts once it is committed what came of the request, and only then: what the run is still doing is to stop now,
   * and would earlier have ended the run some other way. The reason is one that the library stops a run with.
   */
  readonly decided: AbortSignal;
}

/** Shared by all attempts at one run, as a run that is taken over can have an old one that goes on beside the new. */
interface Gate {
  isClosed: boolean;
  readonly decided: AbortController;
  readonly attempts: Set<symbol>;
}

/**
 * The attempts of this launch at its runs, by run ID, with the gate of each run. All of it is synchronous, so an
 * attempt registers either before its gate is closed, and then has it closed, or after, and then finds it closed.
 */
export function runAttempts() {
  // shortcut: a closed gate stays until the runs are launched anew, as an attempt can still come; forget those of runs
  // that ended long ago when a launch lives to see very many cancellations.
  const gates = new Map<string, Gate>();
  const gateOf = (runId: string) => {
    const gate = gates.get(runId) ?? { isClosed: false, decided: new AbortController(), attempts: new Set() };
    gates.set(runId, gate);
    return gate;
  };
  const closeGate: CloseGate = runId => {
    gateOf(runId).isClosed = true;
    return Promise.resolve();
  };
  const register = (runId: string) => {
    const gate = gateOf(runId);
    const attempt = Symbol("attempt");
    gate.attempts.add(attempt);
    /** Call this once nothing of the attempt goes on any more, not even the storing of what it did. */
    const leave = () => {
      // Only the first time: by the next, another attempt can have made the run a new gate.
      const isLeaving = gate.attempts.delete(attempt);
      if (isLeaving && !gate.isClosed && gate.attempts.size === 0) {
        gates.delete(runId);
      }
    };
    return { fence: fenceOf(gate), leave };
  };
  /** Stop what the run is still doing, now that it is committed what came of the request. It never throws. */
  const decide = ({ runId, resolution }: Pick<CancellationIntent, "runId" | "resolution">) => {
    const gate = gateOf(runId);
    gate.isClosed = true;
    gate.decided.abort(
      resolution === "confirmed"
        ? new ConfirmedCancellationError(runId)
        : // Something else ended the run, which the library has recorded.
          new LibraryError.DBOSWorkflowConflictError(runId),
    );
  };
  return {
    register,
    closeGate,
    decide,
    /** Whether any attempt at the run has not left. */
    isUnderWay: (runId: string) => (gates.get(runId)?.attempts.size ?? 0) > 0,
  };
}

export type RunAttempts = ReturnType<typeof runAttempts>;

const fenceOf = (gate: Gate): Fence => ({
  isClosed: () => gate.isClosed,
  refuse: () => {
    gate.decided.signal.throwIfAborted();
    if (gate.isClosed) {
      throw new CancellationRequestedError("The run was asked to be cancelled");
    }
  },
  close: () => {
    gate.isClosed = true;
  },
  decided: gate.decided.signal,
});
