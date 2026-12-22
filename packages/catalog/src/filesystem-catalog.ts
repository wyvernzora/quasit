import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

import { codes, inMemoryCatalog, QuasitError, type TaskCatalog } from "@quasit/core";

import { fileSource } from "./files.js";
import { collect, markers, message, type Formats } from "./tasks.js";

/**
 * Capture the workspace path now and read a fresh tasks/ tree for every run.
 * The formats name the drivers a manifest may use and how each one's file becomes an artifact.
 */
export function filesystemCatalog(formats: Formats, workspace = process.cwd()): TaskCatalog {
  const base = resolve(workspace);
  const names = markers(formats);
  return {
    async snapshot() {
      let tasks;
      try {
        tasks = await collect(formats, fileSource, join(await realpath(base), "tasks"), names);
      } catch (error) {
        if (error instanceof QuasitError) throw error;
        throw new QuasitError(codes.invalid, join(base, "tasks") + ": " + message(error));
      }
      return inMemoryCatalog(tasks).snapshot();
    },
  };
}
