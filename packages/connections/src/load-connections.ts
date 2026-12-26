import type { Json } from "@quasit/core";

import type { Connection, ConnectionDriver, Connections } from "./connection.js";
import { object } from "./fields.js";
import { parseYaml } from "./parse-yaml.js";

/**
 * Load `connections.yaml` source. Each entry's `driver` names one of `drivers`, which build it.
 * Secrets are read from `env` now, so a missing one fails here.
 * An empty file yields no connections. Close the result after closing the engine.
 */
export function loadConnections(
  source: string,
  env: Readonly<Record<string, string | undefined>>,
  drivers: Readonly<Record<string, ConnectionDriver>>,
): Connections {
  return connectionsOf(parseYaml(source) ?? {}, env, drivers);
}

/**
 * Build the connections of an object that holds what `connections.yaml` does, for a host that keeps them elsewhere.
 * Every path in an error and every entry's path start with `base`, the object's JSON Pointer.
 */
export function connectionsOf(
  value: Json,
  env: Readonly<Record<string, string | undefined>>,
  drivers: Readonly<Record<string, ConnectionDriver>>,
  base = "",
): Connections {
  const names = Object.keys(drivers);
  const loaded: Connection[] = [];
  for (const [name, entry] of Object.entries(object(value, base || "/"))) {
    const path = base + "/" + name;
    // Named by the object that holds it, since a name that breaks the rule may be anything, a pasted secret included.
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error("Invalid connection name at " + (base || "/"));
    const data = object(entry, path);
    const create =
      typeof data.driver === "string" && Object.hasOwn(drivers, data.driver) ? drivers[data.driver] : undefined;
    if (!create) throw new Error("Expected " + names.join(" or ") + " at " + path + "/driver");
    loaded.push(create(name, data, env, path));
  }
  return {
    sources: loaded.map(connection => connection.source),
    close: async () => {
      await Promise.all(loaded.map(connection => connection.close()));
    },
  };
}
