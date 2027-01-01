import type { ToolSource } from "@quasit/core";

import type { DescribedTool } from "../../admission/terms.js";
import { refuseRevoked } from "../guards.js";

import type { Hold, Sending } from "./hold.js";
import { type Checked, checkSource, FailedCheckError, leaseLost, recheckCall, type SourceChecking } from "./recheck.js";
import type { Authorize } from "./scope.js";
import { refuseStoppedCall } from "./stop-check.js";

/** What a call may do with the connection that is held for it. */
export interface HeldCall {
  readonly source: ToolSource;
  /**
   * Ask the database whether the call may still be made of the tool that was found. Await it after everything else that
   * is waited for, since `start` cannot see what changes in the database after it. `signal` aborts when the request ends.
   */
  readonly recheck: (found: DescribedTool | undefined, signal?: AbortSignal) => Promise<void>;
  /**
   * Call `initiate`, which begins the one request of the call before it returns, or throw and call nothing. Await
   * nothing between `recheck` and this.
   */
  readonly start: <T>(initiate: () => T) => T;
  /** For each message that the connection needs before the request of the call, such as those that list the tools. */
  readonly setUp: Authorize;
}

/** The connection was replaced, so what was found on it counts no more. */
export class StaleHoldError extends Error {
  override name = "StaleHoldError";
}

/** What became of a call at its handoff. */
export interface Handoff {
  readonly call: HeldCall;
  /** Whether the request was begun, also when beginning it failed. Nothing may begin another then. */
  readonly isStarted: () => boolean;
}

/** Lets the call begin one request on what is held. */
export function handOff(sending: Sending, hold: Hold): Handoff {
  let isStarted = false;
  let checked: Checked | undefined;
  const recheck: HeldCall["recheck"] = async (found, signal) => {
    checked = undefined;
    checked = await recheckCall(during(sending, signal), found);
  };
  const start: HeldCall["start"] = initiate => {
    if (isStarted) {
      throw new Error("A call begins one request at most");
    }
    refuseInitiation(sending, hold, checked);
    const started = hold.start(() => {
      isStarted = true;
      return initiate();
    });
    if (!started) {
      throw new StaleHoldError("The connection was replaced");
    }
    return started.value;
  };
  const setUp = settingUp({ ...sending, edges: [sending.edge] }, hold, () => isStarted);
  return { call: { source: hold.source, recheck, start, setUp }, isStarted: () => isStarted };
}

/**
 * Checks each message that is sent over what is held on its own: those before the call whose request they make way for,
 * and then the answers to what the server asks. The call ends on the connection that it began on, so these go out on it
 * too, also once it was replaced.
 */
export function settingUp(checking: SourceChecking, hold: Hold, isCallBegun = () => false): Authorize {
  return async signal => {
    const checked = await checkSource(during(checking, signal));
    return () => {
      refuseOutdated(checked, checking.stops);
      if (!isCallBegun()) {
        refuseReplaced(hold);
      }
    };
  };
}

/** The same, which the end of a request ends too. */
const during = <C extends Pick<SourceChecking, "stops">>(checking: C, signal?: AbortSignal): C =>
  signal
    ? { ...checking, stops: { ...checking.stops, signal: AbortSignal.any([checking.stops.signal, signal]) } }
    : checking;

/**
 * Refuse a request that is about to begin, by all that can be told without a wait. The policy comes first, since it can
 * take time, close the runs or replace the connection.
 */
function refuseInitiation(sending: Sending, hold: Hold, checked: Checked | undefined) {
  refuseRevoked(sending, { ...sending.edge, recorded: sending.recorded });
  if (!checked) {
    throw new Error("A call begins its request only once it was checked");
  }
  refuseOutdated(checked, sending.stops);
  refuseReplaced(hold);
}

/** Refuse a message whose check no longer holds. */
export function refuseOutdated(checked: Checked, stops: SourceChecking["stops"]) {
  if (!checked.areLeasesHeld()) {
    throw leaseLost();
  }
  refuseStoppedCall(stops);
  if (!checked.isFresh()) {
    throw new FailedCheckError("The check of a request was too long ago");
  }
}

function refuseReplaced(hold: Hold) {
  if (!hold.isCurrent() || !hold.isReady()) {
    throw new StaleHoldError("The connection was replaced");
  }
}
