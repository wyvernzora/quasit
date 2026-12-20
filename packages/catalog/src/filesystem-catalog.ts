import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

import { codes, inMemoryCatalog, QuasitError, type TaskCatalog, type TaskRevision } from "@quasit/core";

import { directories, read, type Directory } from "./files.js";
import { parseManifest } from "./manifest.js";
import { compile } from "./typescript.js";

async function load({ directory, name, files }: Directory): Promise<TaskRevision> {
  let file = "task.yaml";
  try {
    if (!files.has(file)) throw new Error("Missing manifest");
    const metadata = await read(directory, file);
    const spec = parseManifest(metadata, name);
    if (files.has("task.ts") && files.has("task.md")) throw new Error("Found both task.ts and task.md");
    file = spec.file;
    if (!files.has(file)) throw new Error("Missing implementation for " + spec.manifest.runtime);
    const source = await read(directory, file);
    const payload = spec.file === "task.ts" ? { source: compile(source) } : { instructions: source, ...spec.options };
    const artifact = { version: 1, payload };
    const manifest = spec.manifest;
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

/** Capture the workspace path now and read a fresh tasks/ tree for every run. */
export function filesystemCatalog(workspace = process.cwd()): TaskCatalog {
  const base = resolve(workspace);
  return {
    async snapshot() {
      const tasks: TaskRevision[] = [];
      try {
        const root = join(await realpath(base), "tasks");
        for await (const entry of directories(root)) tasks.push(await load(entry));
      } catch (error) {
        if (error instanceof QuasitError) throw error;
        throw new QuasitError(codes.invalid, join(base, "tasks") + ": " + message(error));
      }
      return inMemoryCatalog(tasks).snapshot();
    },
  };
}
