import type { TaskRevision } from "@quasit/core";

/** The models of every inference task the root can reach, so a run needs provider access only for those. */
export function taskModels(tasks: ReadonlyMap<string, TaskRevision>, root: string) {
  const models = new Set<string>();
  const seen = new Set([root]);
  for (const name of seen) {
    const task = tasks.get(name);
    if (!task) continue;
    const { model } = task.artifact.payload;
    if (task.manifest.runtime === "inference" && typeof model === "string") models.add(model);
    for (const { target } of task.manifest.tools ?? []) seen.add(target);
  }
  return Array.from(models);
}
