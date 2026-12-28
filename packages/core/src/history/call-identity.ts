import type { BoundTool } from "../bind/tools.js";
import type { resolveTask } from "../task/resolve.js";

/**
 * What a call's start records of its target. In a test run a call also records its mode, and a tool bound without its
 * source, because the source could not list its tools, is marked `unlisted`. A run without a plan records neither.
 */
export function callIdentity(target: BoundTool | ReturnType<typeof resolveTask>) {
  const mode = "mode" in target && { mode: target.mode };
  if ("task" in target) {
    const { name, driver } = target.task.manifest;
    return { name, driver, revision: target.task.revision, ...mode };
  }
  const { tool } = target;
  const revision = "revision" in target && { revision: target.revision };
  const unlisted = "unlisted" in tool && tool.unlisted === true && { unlisted: true as const };
  const readOnly = tool.readOnly === true && { readOnly: true as const };
  return { name: tool.contract.name, driver: tool.driver ?? "host", ...readOnly, ...revision, ...mode, ...unlisted };
}
