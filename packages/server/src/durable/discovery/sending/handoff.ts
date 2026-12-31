import type { ToolSource } from "@quasit/core";

import { decide, type DescribedTool } from "../../admission/terms.js";
import { unavailable } from "../sources.js";

import type { Hold, Sending } from "./hold.js";
import { type Checked, leaseLost, recheckCall } from "./recheck.js";
import { refuseStoppedCall } from "./stop-check.js";

/** What a call may do with the connection that is held for it. */
export interface HeldCall {
  readonly source: ToolSource;
  /**
   * Ask the database whether the call may still be made of the tool that was found. Await it after everything else that
   * is waited for, since `start` cannot see what changes in the database after it.
   */
  readonly recheck: (found: DescribedTool | undefined) => Promise<void>;
  /**
   * Call `initiate`, which begins the one request of the call before it returns, or throw and call nothing. Await
   * nothing between `recheck` and this.
   */
  readonly start: <T>(initiate: () => T) => T;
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
  /** The first refusal of a call that was not begun. A driver can have caught it or made another error of it. */
  readonly refusal: () => { readonly error: unknown } | undefined;
}

/** Lets the call begin one request on what is held, and none after a refusal, whatever is asked again. */
export function handOff(sending: Sending, hold: Hold): Handoff {
  let isStarted = false;
  let checked: Checked | undefined;
  let refusal: { readonly error: unknown } | undefined;
  const refuse = (error: unknown): never => {
    refusal ??= { error };
    throw refusal.error;
  };
  const recheck: HeldCall["recheck"] = async found => {
    checked = undefined;
    checked = await recheckCall(sending, found).catch(refuse);
  };
  const start: HeldCall["start"] = initiate => {
    if (isStarted) {
      throw new Error("A call begins one request at most");
    }
    try {
      refuseInitiation(sending, hold, checked);
    } catch (error) {
      refuse(error);
    }
    const begin = () => {
      isStarted = true;
      return initiate();
    };
    const started = refusal ? undefined : hold.start(begin);
    return started ? started.value : refuse(new StaleHoldError("The connection was replaced"));
  };
  return {
    call: { source: hold.source, recheck, start },
    isStarted: () => isStarted,
    refusal: () => (isStarted ? undefined : refusal),
  };
}

/**
 * Refuse a request that is about to begin, by all that can be told without a wait. The policy comes first, since it can
 * take time, close the runs or replace the connection.
 */
function refuseInitiation(sending: Sending, hold: Hold, checked: Checked | undefined) {
  if (!isGranted(sending)) {
    throw unavailable();
  }
  if (!checked) {
    throw new Error("A call begins its request only once it was checked");
  }
  if (!checked.areLeasesHeld()) {
    throw leaseLost();
  }
  refuseStoppedCall(sending.stops);
  if (!hold.isCurrent()) {
    throw new StaleHoldError("The connection was replaced");
  }
}

/** A policy that throws grants nothing. What it threw is not told to the task, which would record it. */
function isGranted({ policy, edge, recorded }: Sending) {
  try {
    return decide(policy, edge, { kind: "host", contract: recorded.contract }).allowed;
  } catch {
    return false;
  }
}
