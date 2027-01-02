import type { BoundTool } from "../bind/tools.js";
import type { Invocation } from "../invocation/interface.js";

/** A fresh projection prevents target bindings or executable callbacks reaching the driver. */
export function describeTool([name, target]: [string, BoundTool]): Invocation["tools"][number] {
  const { description, input, output } = "task" in target ? target.task.manifest : target.tool.contract;
  const foreign = !("task" in target) && target.tool.schemaTier === "foreign" && { schemaTier: "foreign" as const };
  const asksPerson = !("task" in target) && target.tool.asksPerson && { asksPerson: true as const };
  return structuredClone({ name, description, input: target.pin?.input ?? input, output, ...foreign, ...asksPerson });
}
