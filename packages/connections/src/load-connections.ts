import type { Connection, ConnectionType, Connections } from "./connection.js";
import { object } from "./fields.js";
import { httpConnection } from "./http-connection.js";
import { mcpConnection } from "./mcp-connection.js";
import { parseYaml } from "./parse-yaml.js";

const types: Readonly<Record<string, ConnectionType>> = { http: httpConnection, mcp: mcpConnection };

/**
 * Load `connections.yaml` source. Secrets are read from `env` now, so a missing one fails here.
 * An empty file yields no connections. Close the result after closing the engine.
 */
export function loadConnections(source: string, env: Readonly<Record<string, string | undefined>>): Connections {
  const value = parseYaml(source);
  const loaded: Connection[] = [];
  for (const [name, entry] of Object.entries(value === null ? {} : object(value, "/"))) {
    const path = "/" + name;
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error("Invalid connection name at " + path);
    const data = object(entry, path);
    const create = typeof data.type === "string" && Object.hasOwn(types, data.type) ? types[data.type] : undefined;
    if (!create) throw new Error("Unknown connection type at " + path + "/type");
    loaded.push(create(name, data, env, path));
  }
  return {
    sources: loaded.map(connection => connection.source),
    close: async () => {
      await Promise.all(loaded.map(connection => connection.close()));
    },
  };
}
