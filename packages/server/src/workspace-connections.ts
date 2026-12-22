import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { loadConnections, type Connections } from "@quasit/connections";
import { codes, QuasitError } from "@quasit/core";

import { connectionDrivers } from "./drivers.js";

/** The namespaces of the server's own tools. A connection of the same name would publish its tools inside them. */
export const reserved = ["kv", "lease"];

/**
 * Load `connections.yaml` from the workspace root. A workspace without one has no connections. A connection that takes
 * a reserved name is refused here, with a message that names it.
 */
export async function workspaceConnections(
  workspace: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<Connections> {
  let source: string;
  try {
    source = await readFile(join(workspace, "connections.yaml"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { sources: [], close: () => Promise.resolve() };
    throw error;
  }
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
