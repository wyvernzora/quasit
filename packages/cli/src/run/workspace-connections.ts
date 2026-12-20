import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { loadConnections, type Connections } from "@quasit/connections";

import { connectionDrivers } from "./drivers.js";

/** Load `connections.yaml` from the workspace root. A workspace without one has no connections. */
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
  try {
    return loadConnections(source, env, connectionDrivers);
  } catch (error) {
    // The loader's messages name fields and variables and never quote a secret.
    throw new Error("connections.yaml: " + (error as Error).message, { cause: error });
  }
}
