import { connectionsOf } from "@quasit/connections";
import type { Json, JsonObject } from "@quasit/core";

import { connectionDrivers } from "../../server/drivers.js";

/** The namespaces of the server's own tools. A connection of the same name would publish its tools inside them. */
export const reserved = ["kv", "lease", "wait", "approval"];

const isObject = (value: Json): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Every name holds a value, so that a check reads no real secret and never fails because one is not set. */
const everySecret = () => ({ value: "set" });

/**
 * Check `connections` at the JSON Pointer `path` by the drivers' rules, without opening anything or reading a secret,
 * and refuse a name the server's own tools take. A secret's name is checked by the drivers' shared rule.
 */
export async function settingsConnections(value: Json, path: string): Promise<JsonObject> {
  if (!isObject(value)) {
    throw new Error("Expected an object at " + path);
  }
  const connections = connectionsOf(value, everySecret, connectionDrivers, path);
  // Building acquires nothing, so closing only releases what the drivers built.
  await connections.close();
  const taken = connections.sources.find(source => reserved.includes(source.name));
  if (taken) {
    throw new Error("Reserved for the server's own tools: the connection name at " + path + "/" + taken.name);
  }
  return value;
}
