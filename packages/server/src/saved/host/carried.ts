import type { KeyValueStore } from "@quasit/core";

import { calledIn } from "../../durable/admission/called.js";
import type { ChangeHost } from "../../durable/changes/make.js";
import type { ChangeOwner } from "../../durable/changes/owner.js";
import { callSource } from "../../durable/discovery/dispatch.js";
import { isolatedCalls } from "../../durable/discovery/isolated.js";
import type { GuardedInstallation } from "../../durable/discovery/sending/drivers.js";
import type { LoadedRun } from "../../durable/evaluation.js";
import type { SavedRunBody } from "../../durable/frames/saved-run/body.js";
import { driversFor, type DrivingHost } from "../../durable/host/drivers.js";
import { liveOutside, loadedRun, type Outside } from "../../durable/host/loaded.js";
import type { Reading } from "../../durable/patient-read.js";
import type { SavedEnvelope } from "../load/envelope.js";
import { savedPermission } from "../load/permission.js";
import type { LoadedSavedRun } from "../load/run.js";

import { runConnections } from "./connections.js";

interface PermittedHost extends DrivingHost {
  readonly connections: GuardedInstallation;
  readonly keyValues: KeyValueStore;
}

/** What the server has now for what it carries out. */
export interface CarryingHost extends Omit<PermittedHost, "changes"> {
  /** What the server's stores are changed with, each time by a permission of its own. */
  readonly changes: Omit<ChangeHost, "holdPermission">;
}

/** One execution of saved tasks, a run's or a poll's. */
export interface Execution {
  /** Who makes a call, which is asked in the step that makes it. */
  readonly owner: () => ChangeOwner;
  readonly body: SavedRunBody;
  /** What holds for a test, or nothing for what is live. */
  readonly test: SavedEnvelope["test"] | undefined;
  readonly reading: Reading;
}

/** The leases that the poll which started the run won for it. A position is only for who answers the claim of a task. */
const claimsOf = ({ start }: SavedRunBody) =>
  start.kind === "poll" ? start.claims.map((claim, position) => ({ ...claim, position })) : [];

/**
 * How the tasks reach what is outside of them, which is checked by what they were given. A test acts on a private state,
 * which has its leases too, and its calls of a connection are those of a live run.
 */
function outsideOf(
  { connections: installed, keyValues, changes }: PermittedHost,
  { owner, body, test, reading }: Execution,
  { terms, policy }: LoadedSavedRun,
): Outside {
  const connections = runConnections(installed, body.selectors);
  if (!test) {
    return liveOutside({ connections, keyValues, policy, changes })(owner, terms, reading, claimsOf(body));
  }
  const { live } = test;
  const leases = () => [];
  const reach = { connections, host: changes, owner, leases, reading };
  const calls: Outside["calls"] = attempt => {
    const guards = { ...attempt, terms, policy };
    const calling = { ...guards, reach, refuseLost: attempt.operations.refuseLost };
    return isolatedCalls({ ...guards, live, callSource: call => callSource(calling, call) });
  };
  return { reach, leases, calls };
}

/** What an execution is carried out with, and the leases that its whole tree of tasks holds by now. */
export function carriedOut(
  host: CarryingHost,
  execution: Execution,
  saved: LoadedSavedRun,
): LoadedRun & Pick<Outside, "leases"> {
  const { owner, body, test, reading } = execution;
  const { limits } = body;
  const permitted = { ...host, changes: { ...host.changes, holdPermission: savedPermission(body) } };
  const outside = outsideOf(permitted, execution, saved);
  const { leases } = outside;
  const driversOf = driversFor(permitted, { owner, limits, test, tasks: saved.graph.tasks, leases, reading });
  // Core takes no run with a binding that is not granted, so a test binds also what it may not call.
  const policy = test ? () => true : saved.policy;
  const called = calledIn(body.selectors);
  return { ...loadedRun({ ...saved, limits, driversOf, outside, policy }), called, leases };
}
