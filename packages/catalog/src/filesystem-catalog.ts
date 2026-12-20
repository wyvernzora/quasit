import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

import { codes, inMemoryCatalog, QuasitError, type CellCatalog, type CellRevision } from "@quasit/core";

import { directories, read, type Directory } from "./files.js";
import { parseManifest } from "./manifest.js";
import { compile } from "./typescript.js";

async function load({ directory, name, files }: Directory): Promise<CellRevision> {
  let file = "cell.yaml";
  try {
    if (!files.has(file)) throw new Error("Missing manifest");
    const metadata = await read(directory, file);
    const spec = parseManifest(metadata, name);
    if (files.has("cell.ts") && files.has("cell.md")) throw new Error("Found both cell.ts and cell.md");
    file = spec.file;
    if (!files.has(file)) throw new Error("Missing implementation for " + spec.manifest.runtime);
    const source = await read(directory, file);
    const payload = spec.file === "cell.ts" ? { source: compile(source) } : { instructions: source, ...spec.options };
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

/** Capture the workspace path now and read a fresh cells/ tree for every run. */
export function filesystemCatalog(workspace = process.cwd()): CellCatalog {
  const base = resolve(workspace);
  return {
    async snapshot() {
      const cells: CellRevision[] = [];
      try {
        const root = join(await realpath(base), "cells");
        for await (const entry of directories(root)) cells.push(await load(entry));
      } catch (error) {
        if (error instanceof QuasitError) throw error;
        throw new QuasitError(codes.invalid, join(base, "cells") + ": " + message(error));
      }
      return inMemoryCatalog(cells).snapshot();
    },
  };
}
