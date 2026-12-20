import type { CellRevision } from "./cell.js";
import type { CellRuntime } from "./cell-runtime.js";
import { compileSchema } from "./compile-schema.js";
import { codes, QuasitError } from "./errors.js";

/** Prepare both validators before allocating runtime capacity. */
export function resolveCell(
  cells: ReadonlyMap<string, CellRevision>,
  runtimes: ReadonlyMap<string, CellRuntime>,
  name: string,
  revision?: string,
) {
  const cell = cells.get(name);
  if (cell?.manifest.name !== name || (revision !== undefined && revision !== cell.revision))
    throw new QuasitError(codes.unavailable, "Unknown cell or revision: " + name);
  const { manifest, artifact } = cell;
  const runtime = runtimes.get(manifest.runtime);
  if (!runtime?.versions.includes(artifact.version))
    throw new QuasitError(codes.unavailable, "Unsupported runtime or artifact version for " + name);
  if (manifest.tools?.length) throw new QuasitError(codes.unavailable, "Missing tool bindings for " + name);
  const input = compileSchema(manifest.input, "/input");
  const output = compileSchema(manifest.output, "/output");
  return { cell, runtime, input, output };
}
