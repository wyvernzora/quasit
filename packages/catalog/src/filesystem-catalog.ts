import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

import { codes, inMemoryCatalog, QuasitError } from "@quasit/core";

import { diskWorkspace } from "./files.js";
import { markers, message, type Formats } from "./tasks.js";
import { loadWorkspace, type WorkspaceCatalog } from "./workspace.js";

/**
 * Capture the workspace path now and read a fresh tasks/ tree, and every mount, for every run.
 * The formats name the drivers a manifest may use and how each one's file becomes an artifact.
 */
export function filesystemCatalog(formats: Formats, workspace = process.cwd()): WorkspaceCatalog {
  const base = resolve(workspace);
  const names = markers(formats);
  return {
    async snapshot() {
      let loaded;
      try {
        loaded = await loadWorkspace(formats, diskWorkspace(base, await realpath(base)), names);
      } catch (error) {
        if (error instanceof QuasitError) throw error;
        throw new QuasitError(codes.invalid, join(base, "tasks") + ": " + message(error));
      }
      return { ...(await inMemoryCatalog(loaded.tasks).snapshot()), mounts: loaded.mounts };
    },
  };
}
