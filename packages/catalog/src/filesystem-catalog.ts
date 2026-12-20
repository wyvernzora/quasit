import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  codes,
  inMemoryCatalog,
  QuasitError,
  type TaskCatalog,
  type TaskFormat,
  type TaskRevision,
} from "@quasit/core";

import { directories, read, type Directory } from "./files.js";
import { parseManifest } from "./manifest.js";

type Formats = Readonly<Record<string, TaskFormat>>;

async function load(formats: Formats, { directory, name, files }: Directory): Promise<TaskRevision> {
  let file = "task.yaml";
  try {
    if (!files.has(file)) throw new Error("Missing manifest");
    const metadata = await read(directory, file);
    const { manifest, format, options } = parseManifest(metadata, name, formats);
    const prepare = format.prepare(options);
    const found = [...new Set(Object.values(formats).map(entry => entry.file))].filter(name => files.has(name));
    if (found.length > 1) throw new Error("Found both " + found.join(" and "));
    file = format.file;
    if (!files.has(file)) throw new Error("Missing implementation for " + manifest.driver);
    const source = await read(directory, file);
    const artifact = prepare(source);
    const revision = createHash("sha256")
      .update(JSON.stringify([manifest, artifact, metadata, source]))
      .digest("hex");
    return { revision, manifest, artifact };
  } catch (error) {
    throw new QuasitError(codes.invalid, join(directory, file) + ": " + message(error));
  }
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Capture the workspace path now and read a fresh tasks/ tree for every run.
 * The formats name the drivers a manifest may use and how each one's file becomes an artifact.
 */
export function filesystemCatalog(formats: Formats, workspace = process.cwd()): TaskCatalog {
  const base = resolve(workspace);
  const markers = ["task.yaml", ...Object.values(formats).map(format => format.file)];
  return {
    async snapshot() {
      const tasks: TaskRevision[] = [];
      try {
        const root = join(await realpath(base), "tasks");
        for await (const entry of directories(root, markers)) tasks.push(await load(formats, entry));
      } catch (error) {
        if (error instanceof QuasitError) throw error;
        throw new QuasitError(codes.invalid, join(base, "tasks") + ": " + message(error));
      }
      return inMemoryCatalog(tasks).snapshot();
    },
  };
}
