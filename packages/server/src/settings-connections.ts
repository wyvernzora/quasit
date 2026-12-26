import { connectionsOf } from "@quasit/connections";
import type { Json, JsonObject } from "@quasit/core";

import { connectionDrivers } from "./drivers.js";
import { isObject } from "./test-plan-request.js";
/** The namespaces of the server's own tools. A connection of the same name would publish its tools inside them. */
export const reserved = ["kv", "lease"];

/**
 * An environment that holds every variable, so that a check reads no real one and never fails because one is unset. A
 * secret's name is checked by the drivers' shared rule.
 */
const everyVariable = new Proxy<Record<string, string>>(
  {},
  {
    getOwnPropertyDescriptor: () => ({ value: "set", writable: true, enumerable: true, configurable: true }),
    get: () => "set",
  },
);

/**
 * Check `connections` at the JSON Pointer `path` by the drivers' rules, without opening anything or reading the
 * environment, and refuse a name the server's own tools take.
 */
export async function settingsConnections(value: Json, path: string): Promise<JsonObject> {
  if (!isObject(value)) throw new Error("Expected an object at " + path);
  const connections = connectionsOf(value, everyVariable, connectionDrivers, path);
  // Building acquires nothing, so closing only releases what the drivers built.
  await connections.close();
  const taken = connections.sources.find(source => reserved.includes(source.name));
  if (taken) throw new Error("Reserved for the server's own tools: the connection name at " + path + "/" + taken.name);
  return value;
}
