import { isDeepStrictEqual } from "node:util";

import type { Secrets } from "@quasit/connections";
import type { JsonObject } from "@quasit/core";

import type { Built } from "./lease.js";
import { buildConnection, type Building, ConnectionProblem } from "./problems.js";

/** One connection with what its entry built, or why it built nothing. */
export interface Slot {
  /** A copy, since whoever supplied the entry can change it later. */
  readonly entry: JsonObject;
  /** The fingerprint of the connection. */
  readonly identity: string;
  readonly built: Built | ConnectionProblem;
  /** What each secret the build looked up answered then, so that a change of one builds the entry again. */
  readonly read: ReadonlyMap<string, ReturnType<Secrets>>;
}

/** Build the entry `name` with the secrets `secrets` answers now, recording each answer. Contacts nothing. */
export function buildSlot(name: string, supplied: JsonObject, { drivers, secrets }: Building): Omit<Slot, "identity"> {
  const entry = structuredClone(supplied);
  const read = new Map<string, ReturnType<Secrets>>();
  const noted: Secrets = secret => {
    const found = secrets(secret);
    read.set(secret, found);
    return found;
  };
  const connectionsOrProblem = buildConnection(name, entry, { drivers, secrets: noted });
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
