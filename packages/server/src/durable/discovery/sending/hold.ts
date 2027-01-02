import { setTimeout } from "node:timers/promises";

import type { ToolPolicy, ToolSource } from "@quasit/core";

import type { Lease } from "../../../connections/lease.js";
import type { IdentifiedLease } from "../../../connections/offer.js";
import type { Preparation, ResourceGates } from "../../../saved/install/gates.js";
import type { ChangeOwner } from "../../changes/owner.js";
import type { SourcePin } from "../../frames/kinds.js";
import { unavailable } from "../sources.js";

import type { Checking, SourceChecking } from "./recheck.js";
import { refuseStoppedCall } from "./stop-check.js";

/** The gates tell nobody when a dependency opens. */
const lookEveryMs = 50;

/** How the connection of a source is held. */
export interface Holding extends Pick<SourceChecking, "owner" | "stops"> {
  readonly gates: Pick<ResourceGates, "prepare">;
  /** Every dependency of the resource that the call goes out on. */
  readonly closure: readonly [string, ...string[]];
  /** Holds the connections offered now until the lease is released. */
  readonly connections: { readonly acquire: () => IdentifiedLease };
  /** The connection that the run was admitted with. */
  readonly pin: SourcePin;
}

/** One call that is to send one request. */
export interface Sending extends Checking, Holding {
  readonly policy: ToolPolicy;
}

/** A connection that stays open until it is released, for one call or one list. */
export interface Hold extends Preparation {
  readonly source: ToolSource;
  /** Whether the connection is still the one that a new call would get. */
  readonly isCurrent: () => boolean;
}

/** A dependency of a poll's connection changed before the poll sent anything. It is to be decided anew, not to wait. */
export class PollSupersededError extends Error {
  override name = "PollSupersededError";
}

/** Refuse to go on with a call whose connection changed, unless it is a run's. */
export function refuseSuperseded({ kind }: ChangeOwner) {
  if (kind === "poll") {
    throw new PollSupersededError("What the poll depends on has changed");
  }
}

/**
 * Hold the connection once all that it depends on is ready, however long a run waits for that until it is stopped. It
 * holds nothing while it waits. Refuses a connection that is not the one of the run.
 */
export async function holdWhenReady(holding: Holding): Promise<Hold> {
  const { owner, stops } = holding;
  for (;;) {
    refuseStoppedCall(stops);
    const hold = holdReady(holding);
    if (hold) {
      return hold;
    }
    refuseSuperseded(owner);
    // An abort ends the pause, and the next look then says why.
    const pauseMs = Math.min(lookEveryMs, stops.clock.remainingMs());
    await setTimeout(pauseMs, undefined, { signal: stops.signal }).catch(() => undefined);
  }
}

/**
 * The source of that name among those that are held. A held source is an object that a driver of this server made, with
 * `name` and `list` as plain properties that do not change.
 */
const heldSource = ({ sources }: Pick<Lease, "sources">, name: string) => sources.find(held => held.name === name);

function holdReady({ gates, closure, connections, pin: { name, identity } }: Holding): Hold | undefined {
  const lease = connections.acquire();
  const preparation = gates.prepare(closure, () => lease);
  if (!preparation) {
    lease.release();
    return undefined;
  }
  const source = identity !== null && lease.identity(name) === identity ? heldSource(lease, name) : undefined;
  if (!source) {
    preparation.release();
    throw unavailable();
  }
  return { ...preparation, source, isCurrent: () => lease.isCurrent(name) };
}
