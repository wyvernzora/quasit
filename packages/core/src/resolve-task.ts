import type { TaskRevision } from "./task.js";
import type { TaskRuntime } from "./task-runtime.js";
import { compileSchema } from "./compile-schema.js";
import { codes, QuasitError } from "./errors.js";

/** Prepare both validators before allocating runtime capacity. */
export function resolveTask(
  tasks: ReadonlyMap<string, TaskRevision>,
  runtimes: ReadonlyMap<string, TaskRuntime>,
  name: string,
  revision?: string,
) {
  const task = tasks.get(name);
  if (task?.manifest.name !== name || (revision !== undefined && revision !== task.revision))
    throw new QuasitError(codes.unavailable, "Unknown task or revision: " + name);
  const { manifest, artifact } = task;
  const runtime = runtimes.get(manifest.runtime);
  if (!runtime?.versions.includes(artifact.version))
    throw new QuasitError(codes.unavailable, "Unsupported runtime or artifact version for " + name);
  const input = compileSchema(manifest.input, "/input");
  const output = compileSchema(manifest.output, "/output");
  return { task, runtime, input, output };
}
