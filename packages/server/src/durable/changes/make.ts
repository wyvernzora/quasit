import { codes, type HostTool, type JsonObject, QuasitError } from "@quasit/core";

import { type LeaseAcquisition, LeaseLostError, requireLeases } from "../../store/leases/acquisition.js";
import type { Queryable } from "../../store/queryable.js";
import type { Edge } from "../admission/graph.js";

import { type ChangeOwner, holdOwner, type HoldReservation } from "./owner.js";
import { type Changed, changingTools } from "./tools.js";
import { changeOnce, type Guarding, type Sessions } from "./transaction.js";

/** What the server gives durable runs to change what it stores with. */
export interface ChangeHost {
  /** Of the database that has both the runs and what they change. */
  readonly sessions: Sessions;
  /**
   * Lock what grants this binding until the transaction ends, and answer whether it does now. The lock must not be
   * stronger than `FOR SHARE`: a change holds it while it waits for the poll that it belongs to, and the decision of
   * that poll takes the two in the other order.
   */
  readonly holdPermission: (db: Queryable, edge: Edge) => Promise<boolean>;
  readonly holdReservation?: HoldReservation;
}

/** The binding may not be used any more. */
export class PermissionLostError extends Error {
  override name = "PermissionLostError";
}

interface Asking extends Edge, Pick<Guarding<unknown>, "signal" | "refuse"> {
  readonly input: JsonObject;
}

export interface LocalChanges {
  readonly tools: readonly (Pick<HostTool, "contract" | "driver"> & {
    /** Make the change once, or fail with nothing committed, unless with an `UnknownCommitError`. */
    readonly change: (asking: Asking) => Promise<JsonObject>;
  })[];
  /**
   * The leases that the execution won, or was given as it began, and has not given back, lost ones too. For the host
   * alone: a task is told none.
   */
  readonly held: () => readonly LeaseAcquisition[];
}

/**
 * The changes of one execution, whose whole tree of tasks shares the leases that it holds, those of `given` from the
 * start. They must be asked for one at a time. `owner` is asked at each, in the step of its call.
 *
 * Every change locks in one order: the leases, those held and those asked for together, the entry, the permission and
 * the owner. The owner is last, since a lock on it keeps a cancellation or another server waiting, and another change
 * can take long to let go of a lease or an entry. Only then, when it waits for nothing more, does the change check all
 * that it depends on and write.
 */
export function localChanges(
  host: ChangeHost,
  owner: () => ChangeOwner,
  given: readonly LeaseAcquisition[] = [],
): LocalChanges {
  let held = given;
  const make = async (tool: (typeof changingTools)[number], { input, signal, refuse, caller, binding }: Asking) => {
    const asking = owner();
    const { lock, apply } = tool.change(input);
    const work = async (db: Queryable) => {
      await lock(db, held);
      if (!(await host.holdPermission(db, { caller, binding }))) {
        throw new PermissionLostError("The binding is not granted any more");
      }
      await holdOwner(db, asking, host.holdReservation);
      await requireLeases(db, held).catch(withoutKeys);
      return apply(db, held);
    };
    const changed = await changeOnce(host.sessions, { signal, refuse, work });
    held = heldAfter(held, changed);
    return changed.output;
  };
  return {
    tools: changingTools.map(tool => ({
      contract: tool.contract,
      driver: "host",
      change: asking => make(tool, asking),
    })),
    held: () => held,
  };
}

const heldAfter = (held: readonly LeaseAcquisition[], { won = [], released = [] }: Changed) => [
  ...held.filter(lease => !released.includes(lease)),
  ...won,
];

function withoutKeys(error: unknown): never {
  throw error instanceof LeaseLostError ? new QuasitError(codes.lease_lost, "Leases were lost") : error;
}
