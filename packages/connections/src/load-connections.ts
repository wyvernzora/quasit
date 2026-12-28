import type { Json, JsonObject } from "@quasit/core";

import type { Connection, ConnectionDriver, Connections, Secrets } from "./connection.js";
import { jsonObject } from "./fields.js";

type Drivers = Readonly<Record<string, ConnectionDriver>>;

/**
 * Build the connections of an object that maps each name to its entry. Each entry's `driver` names one of `drivers`,
 * which build it. Secrets are looked up by name in `secrets` now, so a missing one fails here. Close the result after
 * closing the engine.
 * Every path in an error and every entry's path start with `base`, the object's JSON Pointer.
 */
export function connectionsOf(value: Json, secrets: Secrets, drivers: Drivers, base = ""): Connections {
  const names = Object.keys(drivers);
  const loaded: Connection[] = [];
  for (const [name, entry] of Object.entries(jsonObject(value, base || "/"))) {
    const path = base + "/" + name;
    checkName(name, base);
    const data = jsonObject(entry, path);
    const create = registeredDriver(data, drivers, names, path);
    loaded.push(create(name, data, secrets, path));
  }
  return connectionsFrom(loaded);
}

function checkName(name: string, base: string) {
  // Named by the object that holds it, since a name that breaks the rule may be anything, a pasted secret included.
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
    throw new Error("Invalid connection name at " + (base || "/"));
  }
}

function registeredDriver(data: JsonObject, drivers: Drivers, names: readonly string[], path: string) {
  const create =
    typeof data.driver === "string" && Object.hasOwn(drivers, data.driver) ? drivers[data.driver] : undefined;
  if (!create) {
    throw new Error("Expected " + names.join(" or ") + " at " + path + "/driver");
  }
  return create;
}

function connectionsFrom(loaded: readonly Connection[]): Connections {
  return {
    sources: loaded.map(connection => connection.source),
    close: async () => {
      await Promise.all(loaded.map(connection => connection.close()));
    },
  };
}
