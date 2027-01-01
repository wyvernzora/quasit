import type { ConnectionDriver, Secrets } from "@quasit/connections";

import { leaseOn, offerOf } from "../../connections/offer.js";
import { ConnectionProblem } from "../../connections/problems.js";
import { builtConnections } from "../../connections/replaced.js";
import { buildSlot, builtFrom, type Slot } from "../../connections/slot.js";
import { connectionDrivers } from "../../server/drivers.js";
import type { SavedConnection } from "../activate/settings/form.js";
import { driverEntry } from "../activate/settings/rules.js";
import { usedIdentity } from "../admit/access.js";

import type { Built } from "./gates.js";

/** Why a connection that may be used cannot be. It has no value and no address. */
export interface UnbuiltConnection {
  readonly connectionId: string;
  /** Why its secret has no value that can be sent, or `connection_refused` by its driver. */
  readonly code: string;
}

export type ConnectionDrivers = Readonly<Record<string, ConnectionDriver>>;

/** Build a connection under its ID, so that its name is no part of it. Contacts nothing. */
function slotOf(connection: SavedConnection, drivers: ConnectionDrivers, secrets: Secrets): Slot {
  const { id } = connection;
  const entry = driverEntry(connection);
  // Neither its name nor that of its secret, so that a run goes on with another credential of the same account.
  const identity = usedIdentity(connection);
  try {
    return { ...buildSlot(id, entry, { drivers, secrets }), identity };
  } catch {
    // Whatever a driver throws is dropped, since it can quote what it was given.
    const built = new ConnectionProblem(id, "connection_refused", id, "The driver refuses the connection");
    return { entry, identity, built, read: new Map() };
  }
}

/**
 * The connections of the live settings by their IDs. One that is replaced or dropped is closed once, when no lease
 * holds it any more.
 */
export class LiveConnections {
  #slots: ReadonlyMap<string, Slot> = new Map();
  readonly #built = builtConnections();
  readonly #drivers: ConnectionDrivers;

  constructor(drivers: ConnectionDrivers = connectionDrivers) {
    this.#drivers = drivers;
  }

  /** Hold the connection in the place of the one before, which stays if it was built from the same. */
  install(connection: SavedConnection, secrets: Secrets): Built {
    const { id } = connection;
    const present = this.#slots.get(id);
    const isSame =
      present?.identity === usedIdentity(connection) && builtFrom(present, driverEntry(connection), secrets);
    const slot = isSame ? present : slotOf(connection, this.#drivers, secrets);
    this.#hold(new Map([...this.#slots, [id, slot]]));
    if (slot.built instanceof ConnectionProblem) {
      throw new Error("The connection cannot be built");
    }
    return {
      release: () => {
        if (this.#slots.get(id) === slot) {
          this.drop(id);
        }
      },
    };
  }

  drop(id: string) {
    this.#hold(new Map([...this.#slots].filter(([other]) => other !== id)));
  }

  /** Have those of `ids` that could not be built tried again, also from what they were to be built from before. */
  forgetProblems(ids: readonly string[]) {
    const isBroken = (id: string, { built }: Slot) => ids.includes(id) && built instanceof ConnectionProblem;
    this.#hold(new Map([...this.#slots].filter(([id, slot]) => !isBroken(id, slot))));
  }

  /** A lease on those of `ids` that are held now. */
  lease(ids: readonly string[]) {
    return leaseOn(() => offerOf(new Map([...this.#slots].filter(([id]) => ids.includes(id))), []));
  }

  problems(): readonly UnbuiltConnection[] {
    return [...this.#slots].flatMap(([connectionId, { built }]) =>
      built instanceof ConnectionProblem ? [{ connectionId, code: built.code }] : [],
    );
  }

  /** Close every connection that is still open, also one that a lease holds. */
  close() {
    return this.#built.close();
  }

  #hold(next: ReadonlyMap<string, Slot>) {
    this.#built.replace(this.#slots, next);
    this.#slots = next;
  }
}
