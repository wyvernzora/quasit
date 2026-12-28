import { compileSchema } from "../schema/compile.js";
import { codes, QuasitError } from "../errors.js";

import type { TaskRevision } from "./manifest.js";
import type { TaskDriver } from "./driver.js";

/** Prepare both validators before allocating driver capacity. */
export function resolveTask(
  tasks: ReadonlyMap<string, TaskRevision>,
  drivers: ReadonlyMap<string, TaskDriver>,
  name: string,
  revision?: string,
) {
  const task = tasks.get(name);
  if (task?.manifest.name !== name || (revision !== undefined && revision !== task.revision)) {
    throw new QuasitError(codes.unavailable, "Unknown task or revision: " + name);
  }
  const { manifest, artifact } = task;
  const driver = drivers.get(manifest.driver);
  if (!driver?.versions.includes(artifact.version)) {
    throw new QuasitError(codes.unavailable, "Unsupported driver or artifact version for " + name);
  }
  const input = compileSchema(manifest.input, "/input");
  const output = compileSchema(manifest.output, "/output");
  return { task, driver, input, output };
}
