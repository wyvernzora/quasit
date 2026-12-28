import { isDeepStrictEqual } from "node:util";

import type { Secrets } from "@quasit/connections";
import type { JsonObject } from "@quasit/core";

import type { Built } from "./lease.js";
import { buildConnection, ConnectionProblem } from "./problems.js";

/** One entry of the settings with what it built, or why it built nothing. */
export interface Slot {
  readonly entry: JsonObject;
  readonly built: Built | ConnectionProblem;
  /** What each secret the build looked up answered then, so that a change of one builds the entry again. */
  readonly read: ReadonlyMap<string, ReturnType<Secrets>>;
}

/** Build the entry `name` with the secrets `secrets` answers now, recording each answer. Contacts nothing. */
export function buildSlot(name: string, entry: JsonObject, secrets: Secrets): Slot {
  const read = new Map<string, ReturnType<Secrets>>();
  const connectionsOrProblem = buildConnection(name, entry, secret => {
    const found = secrets(secret);
    read.set(secret, found);
    return found;
  });
  const built =
    connectionsOrProblem instanceof ConnectionProblem
      ? connectionsOrProblem
      : { connections: connectionsOrProblem, users: 0, kept: true };
  return { entry, built, read };
}

/** Whether `slot` was built from `entry`, key order ignored, with the secrets `secrets` answers now. */
export const builtFrom = (slot: Slot, entry: JsonObject, secrets: Secrets) =>
  isDeepStrictEqual(slot.entry, entry) &&
  [...slot.read].every(([name, found]) => isDeepStrictEqual(secrets(name), found));

/** The slot of each entry: the first of `held` built from it with the secrets `secrets` answers now, else a new one. */
export function nextSlots(connections: JsonObject, held: readonly ReadonlyMap<string, Slot>[], secrets: Secrets) {
  const next = new Map<string, Slot>();
  for (const [name, value] of Object.entries(connections)) {
    const entry = value as JsonObject;
    const kept = held.map(slots => slots.get(name)).find(slot => slot && builtFrom(slot, entry, secrets));
    next.set(name, kept ?? buildSlot(name, entry, secrets));
  }
  return next;
}
