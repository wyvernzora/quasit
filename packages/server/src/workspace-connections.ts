import { join } from "node:path";

import { loadConnections, type Connections } from "@quasit/connections";
import { codes, QuasitError } from "@quasit/core";

import { connectionDrivers } from "./drivers.js";
import { optionalText } from "./optional-text.js";

/** The namespaces of the server's own tools. A connection of the same name would publish its tools inside them. */
export const reserved = ["kv", "lease"];

/** Load `connections.yaml` from the workspace root, as `connectionsFrom` does with its text. */
export async function workspaceConnections(
  workspace: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<Connections> {
  return connectionsFrom(await optionalText(join(workspace, "connections.yaml")), env);
}

/**
 * Load the text of `connections.yaml`, or undefined without one, which gives no connections. A connection that takes a
 * reserved name is refused here, with a message that names it.
 */
export async function connectionsFrom(
  source: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): Promise<Connections> {
  if (source === undefined) return { sources: [], close: () => Promise.resolve() };
  let connections: Connections;
  try {
    connections = loadConnections(source, env, connectionDrivers);
  } catch (error) {
    // The loader's messages name fields, connections and variables, and quote no other value from the file.
    throw new QuasitError(codes.invalid, "connections.yaml: " + (error as Error).message, { cause: error });
  }
  const taken = connections.sources.find(({ name }) => reserved.includes(name));
  if (!taken) return connections;
  // Loading contacts nothing, so closing only releases what the drivers built.
  await connections.close();
  throw new QuasitError(
    codes.invalid,
    `connections.yaml: The connection name ${taken.name} is reserved for the server's own tools`,
  );
}
