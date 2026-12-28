import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

import { codes, inMemoryCatalog, QuasitError } from "@quasit/core";

import { diskWorkspace } from "../workspace/disk.js";
import type { Overlay } from "../overlay/parse.js";
import type { OverlayCatalog } from "../overlay/roots.js";
import { errorMessage, markerFiles, type Formats } from "../task/load.js";
import { loadWorkspace } from "../workspace/load.js";
import type { OverlaidOptions } from "../case/overlaid.js";

/**
 * Capture the workspace path now and read a fresh tasks/ tree, and every mount, for every run, or for every load
 * under an overlay. The formats name the drivers a manifest may use and how each one's file becomes an artifact.
 */
export function filesystemCatalog(formats: Formats, workspace = process.cwd()): OverlayCatalog {
  const base = resolve(workspace);
  const load = { formats, markers: markerFiles(formats) };
  async function loadTasks(overlay?: Overlay, options?: OverlaidOptions) {
    let loaded;
    try {
      loaded = await loadWorkspace(load, diskWorkspace(base, await realpath(base)), { overlay, options });
    } catch (error) {
      if (error instanceof QuasitError) {
        throw error;
      }
      throw new QuasitError(codes.invalid, join(base, "tasks") + ": " + errorMessage(error));
    }
    return {
      ...(await inMemoryCatalog(loaded.tasks).snapshot()),
      mounts: loaded.mounts,
      files: loaded.files,
      directories: loaded.directories,
      ...(loaded.cases && { cases: loaded.cases }),
    };
  }
  return {
    async snapshot() {
      const { tasks, mounts } = await loadTasks();
      return { tasks, mounts };
    },
    overlaid: loadTasks,
  };
}
