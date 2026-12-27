import { isDeepStrictEqual } from "node:util";

import type { Secrets } from "@quasit/connections";
import type { JsonObject } from "@quasit/core";

import type { Built } from "./connection-lease.js";
import { buildConnection, ConnectionProblem } from "./connection-problems.js";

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
  const made = buildConnection(name, entry, secret => {
    const found = secrets(secret);
    read.set(secret, found);
    return found;
  });
  const built = made instanceof ConnectionProblem ? made : { connections: made, users: 0, kept: true };
  return { entry, built, read };
}

/** Whether `slot` was built from `entry`, key order ignored, with the secrets `secrets` answers now. */
export const builtFrom = (slot: Slot, entry: JsonObject, secrets: Secrets) =>
  isDeepStrictEqual(slot.entry, entry) &&
  [...slot.read].every(([name, found]) => isDeepStrictEqual(secrets(name), found));
