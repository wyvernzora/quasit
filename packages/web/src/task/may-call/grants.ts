import type { ToolList } from "@quasit/api/internal";

import type { EditedTool } from "../../draft/task-values.js";
import { calledText } from "../../tasks/entries.js";
import { type Linked, targetName } from "../../tasks/saved.js";

/** What is known of what the grants of a task lead to. */
export interface Known {
  readonly linked: Linked;
  /** The tools as they were read last, if they were. */
  readonly tools: ToolList | undefined;
  /** The connections that the server could not make ready, by ID. */
  readonly unbuilt: readonly string[];
}

/** Whether a tool only reads, or nothing where that is not known, as until the tools were read. */
export function readOnlyOf({ target }: Pick<EditedTool, "target">, tools: ToolList | undefined): boolean | undefined {
  const own = tools?.builtins.find(({ id }) => id === target.id);
  const connection = tools?.connections.find(({ connectionId }) => connectionId === target.id);
  return (own ?? connection?.tools.find(({ name }) => "tool" in target && name === target.tool))?.readOnly;
}

/** What a grant leads to. */
export interface CallNode {
  readonly target: string;
  readonly title: string;
  /** What it is, in words. */
  readonly sub: string;
}

/** The words for a tool of a connection, or that there is none such any more where the connections were read. */
function connectionText(id: string, verb: string, { linked, unbuilt }: Known) {
  const connection = linked.connections?.find(({ connectionId }) => connectionId === id);
  if (!connection) {
    return linked.connections ? "Does not exist" : "";
  }
  return verb + connection.name + (unbuilt.includes(id) ? ", broken" : "");
}

function nodeText(tool: EditedTool, known: Known) {
  const { kind, id } = tool.target;
  if (kind === "task") {
    const task = known.linked.tasks.get(id);
    return task ? calledText(task) : "Does not exist";
  }
  const readOnly = readOnlyOf(tool, known.tools);
  const verb = readOnly === undefined ? "" : readOnly ? "Reads, " : "Writes, ";
  return kind === "connection" ? connectionText(id, verb, known) : verb ? verb + "built in" : "Built in";
}

export function nodeOf(tool: EditedTool, known: Known): CallNode {
  const target = targetName(tool.target, known.linked);
  return { target, title: target, sub: nodeText(tool, known) };
}
