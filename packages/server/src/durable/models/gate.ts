import type { Invocation, IssuedCall } from "@quasit/core";

import type { SpendRequest } from "../../store/spend/reserve.js";
import { unlessRequested } from "../cancellation/undecided.js";
import { stopIfLost } from "../discovery/guards.js";
import type { Reach } from "../discovery/reach.js";
import { refuseOutdated } from "../discovery/sending/handoff.js";
import { type Checked, askPatiently, checkSource } from "../discovery/sending/recheck.js";
import type { StopConditions } from "../discovery/sending/stop-check.js";
import type { Stoppable } from "../host/attempt.js";
import { chargeRequest, type SpendHost } from "../host/model-spend.js";

import type { RequestGate } from "./transport.js";

/** How an execution of a run asks models. */
export interface Spending extends Pick<Reach, "owner" | "leases" | "reading"> {
  readonly host: Reach["host"] & SpendHost;
}

export interface Attempted {
  readonly invocation: Pick<Invocation, "signal" | "limits">;
  /** The place of the request in the run. */
  readonly issued: IssuedCall;
  /** Its number among the requests of its invocation. */
  readonly attempt: number;
  readonly allowance: Pick<SpendRequest, "grant" | "limits">;
}

const callerOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

/**
 * Charges the request once its connection is ready, then checks that the run still goes on, and looks at all that can
 * stop it right before the first byte. Make it in the step that records the answer. `settle` tells the tokens that the
 * request used, and never fails: one whose tokens nobody tells stays charged.
 */
export function chargingGate(spending: Spending, run: Stoppable, attempted: Attempted) {
  const { host, leases, reading } = spending;
  const { invocation, issued, attempt, allowance } = attempted;
  const owner = spending.owner();
  const path = callerOf(issued.path);
  let tell: ((tokens: number) => Promise<unknown>) | undefined;
  let passed: { readonly checked: Checked; readonly stops: StopConditions } | undefined;
  const ended = Promise.withResolvers<undefined>();
  const check: RequestGate["check"] = async signal => {
    // An attempt at a run ends only once nothing of it has a connection.
    run.late.add(ended.promise);
    const stops = stopsOf(run, invocation, signal);
    const charge = (refuse: () => void) =>
      chargeRequest(host, { owner, path, attempt, signal: stops.signal, refuse, ...allowance });
    tell = await askPatiently({ owner, stops, reading }, charge);
    passed = { checked: await checkSource({ host, owner, leases, edges: undefined, stops, reading }), stops };
  };
  const gate: RequestGate = {
    signal: invocation.signal,
    onEnd: () => {
      run.late.delete(ended.promise);
      ended.resolve(undefined);
    },
    check,
    handOff: () => {
      if (!passed) {
        throw new Error("A request is sent only once it was checked");
      }
      refuseOutdated(passed.checked, passed.stops);
      run.handedOff.add(issued.path);
    },
    refused: (reason, signal) => unlessRequested(run.fence, signal, () => stopIfLost(run, { signal }, reason)),
  };
  const settle = async (tokens: number) => {
    await tell?.(tokens).catch(() => undefined);
  };
  return { gate, settle };
}

function stopsOf({ clock, fence, operations }: Stoppable, invocation: Attempted["invocation"], signal: AbortSignal) {
  const refuseStopped = () => {
    // Core refuses to tell what is left of a task that is over.
    void Object.keys(invocation.limits);
    // Last, since a task or a run that is over ends as that. The check knows nothing of leases in a private state.
    operations.refuseLost();
  };
  return { signal: AbortSignal.any([invocation.signal, signal]), clock, fence, refuseStopped };
}
