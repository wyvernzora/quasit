import type { KeyValueStore } from "@quasit/core";

import type { ChangeHost } from "../../durable/changes/make.js";
import { runOwner } from "../../durable/changes/owner.js";
import { callSource } from "../../durable/discovery/dispatch.js";
import { isolatedCalls } from "../../durable/discovery/isolated.js";
import type { GuardedInstallation } from "../../durable/discovery/sending/drivers.js";
import type { SavedRunBody } from "../../durable/frames/saved-run/body.js";
import { liveOutside, type Outside } from "../../durable/host/loaded.js";
import type { Reading } from "../../durable/patient-read.js";
import type { LoadedSavedRun } from "../load/run.js";

import { runConnections } from "./connections.js";

/** What a run of saved tasks reaches of the server. */
export interface ReachedHost {
  readonly connections: GuardedInstallation;
  readonly keyValues: KeyValueStore;
  /** What the run changes what the server stores with, by the permission of this run. */
  readonly changes: ChangeHost;
}

/** A run that reaches something, in the present execution of it. */
export interface ReachingRun {
  readonly id: string;
  readonly body: SavedRunBody;
  /** The exact targets that a test may really call. Nothing for a live run. */
  readonly live: readonly string[] | undefined;
  readonly reading: Reading;
}

/** The leases that the poll which started the run won for it. A position is only for who answers the claim of a task. */
const claimsOf = ({ start }: SavedRunBody) =>
  start.kind === "poll" ? start.claims.map((claim, position) => ({ ...claim, position })) : [];

/**
 * How a run of saved tasks reaches what is outside of them, which is checked by what it was given. A test acts on a
 * private state, which has its leases too, and its calls of a connection are those of a live run.
 */
export function savedOutside(
  { connections: installed, keyValues, changes }: ReachedHost,
  { id, body, live, reading }: ReachingRun,
  { terms, policy }: Pick<LoadedSavedRun, "terms" | "policy">,
): Outside {
  const connections = runConnections(installed, body.selectors);
  if (!live) {
    return liveOutside({ connections, keyValues, policy, changes })(id, terms, reading, claimsOf(body));
  }
  const leases = () => [];
  const reach = { connections, host: changes, owner: () => runOwner(id), leases, reading };
  const calls: Outside["calls"] = attempt => {
    const guards = { ...attempt, terms, policy };
    const calling = { ...guards, reach, refuseLost: attempt.operations.refuseLost };
    return isolatedCalls({ ...guards, live, callSource: call => callSource(calling, call) });
  };
  return { reach, leases, calls };
}
