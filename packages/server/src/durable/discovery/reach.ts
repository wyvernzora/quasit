import type { ConnectionHolder } from "../../connections/holder.js";
import type { ResourceGates } from "../../saved/install/gates.js";
import type { ChangeHost, LocalChanges } from "../changes/make.js";
import type { ChangeOwner } from "../changes/owner.js";
import type { SourcePin } from "../frames/kinds.js";

import type { Guarded } from "./sending/drivers.js";
import type { Holding } from "./sending/hold.js";
import type { SourceChecking } from "./sending/recheck.js";

/** The connections of a server's durable runs. */
export interface RunConnections {
  readonly holder: Pick<ConnectionHolder, "acquire"> & Guarded;
  readonly gates: Pick<ResourceGates, "prepare">;
  /** Every dependency of the connection of this name. */
  readonly closureOf: (name: string) => Holding["closure"];
}

/** How one execution of a run reaches the sources of its tools. A test run has none. */
export interface Reach {
  readonly connections: RunConnections;
  readonly host: ChangeHost;
  /** The execution that the present step is of. */
  readonly owner: () => ChangeOwner;
  /** What the whole tree of its tasks holds by now. */
  readonly leases: LocalChanges["held"];
  readonly reading: SourceChecking["reading"];
}

/** What a request to the source of this pin is held and checked by. Call it in the step that makes the request. */
export function reaching(
  { connections, host, owner, leases, reading }: Reach,
  pin: SourcePin,
): Omit<Holding, "stops"> & Omit<SourceChecking, "stops" | "edges"> {
  const { holder, gates, closureOf } = connections;
  const held = { gates, closure: closureOf(pin.name), connections: holder, pin };
  return { ...held, host, owner: owner(), leases, reading };
}
