import { connectionsOf, isHeaderValue, isSecretName } from "@quasit/connections";
import type { Json, JsonObject } from "@quasit/core";

import { connectionsPath } from "../connections/problems.js";
import { connectionDrivers } from "../server/drivers.js";
import { isObject } from "../request/test-plan.js";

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
 * The secrets a settings write sets with its document, whose connections are `connections`: `value` is an object of
 * secret values by name, each name one a secret is set by and named by a connection of the document, so the write
 * never sets a secret that nothing sends, and each value a header value. A refusal names `/secrets` and the rule
 * broken, and quotes neither a name nor a value, since either may be a pasted secret.
 */
export async function settingsSecrets(value: Json | undefined, connections: JsonObject) {
  if (value === undefined) return new Map<string, string>();
  if (!isObject(value)) throw new Error("Expected an object at /secrets");
  const entries = Object.entries(value);
  if (entries.some(([name]) => !isSecretName(name)))
    throw new Error("Expected 1 to 64 of A-Z a-z 0-9 _ - as each name at /secrets");
  const values = new Map<string, string>();
  for (const [name, given] of entries) {
    if (typeof given !== "string" || !isHeaderValue(given))
      throw new Error("Expected a valid header value as each value at /secrets");
    values.set(name, given);
  }
  if (values.size === 0) return values;
  const names = await named(connections);
  if ([...values.keys()].some(name => !names.has(name)))
    throw new Error("Expected only secrets that a connection names at /secrets");
  return values;
}
