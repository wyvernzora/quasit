import { connectionsOf } from "@quasit/connections";
import type { JsonObject } from "@quasit/core";

import { connectionsPath } from "../connections/problems.js";
import { connectionDrivers } from "../server/drivers.js";

/** The names of the secrets that `connections`, which passed the shape check, read when built. Contacts nothing. */
async function named(connections: JsonObject) {
  const names = new Set<string>();
  const read = (name: string) => {
    names.add(name);
    return { value: "set" };
  };
  // Building acquires nothing, so closing only releases what the drivers built.
  await connectionsOf(connections, read, connectionDrivers, connectionsPath).close();
  return names;
}

/**
 * The secrets a settings write sets with its document, whose connections are `connections`, from the values by name
 * that the API document's check let through: each name must be named by a connection of the document, so the write
 * never sets a secret that nothing sends. A refusal names `/secrets` and the rule broken, and quotes neither a name
 * nor a value, since either may be a pasted secret.
 */
export async function settingsSecrets(given: Readonly<Record<string, string>> | undefined, connections: JsonObject) {
  const values = new Map(Object.entries(given ?? {}));
  if (values.size === 0) {
    return values;
  }
  const names = await named(connections);
  if ([...values.keys()].some(name => !names.has(name))) {
    throw new Error("Expected only secrets that a connection names at /secrets");
  }
  return values;
}
