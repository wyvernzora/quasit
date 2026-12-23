import type { BoundTool } from "./bind-tools.js";
import type { resolveTask } from "./resolve-task.js";

/**
 * What a call's start records of its target. In a test run a call also records its mode, which a run without a plan
 * never records.
 */
export function callIdentity(target: BoundTool | ReturnType<typeof resolveTask>) {
  const mode = "mode" in target && { mode: target.mode };
  if ("task" in target) {
    const { name, driver } = target.task.manifest;
    return { name, driver, revision: target.task.revision, ...mode };
  }
  const { tool } = target;
  const revision = "revision" in target && { revision: target.revision };
  return { name: tool.contract.name, driver: tool.driver ?? "host", ...revision, ...mode };
}
