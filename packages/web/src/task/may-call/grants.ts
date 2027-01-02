import type { ToolList } from "@quasit/api/internal";

import type { EditedTool } from "../../draft/task-values.js";
import { calledText, type TaskEntry } from "../../tasks/entries.js";
import type { CallNode } from "../../tasks/may-call.js";
import { type Linked, targetName } from "../../tasks/saved.js";
import { shortName } from "../../tasks/sets.js";

/** One grant of a task: what it calls, and the line under its name. */
export interface Grant {
  readonly tool: EditedTool;
  readonly node: CallNode;
  /** What it leads to, with the alias where another grant leads there too. */
  readonly name: string;
  readonly line: string;
}

/** What is known of what the grants of a task lead to. */
export interface Known {
  readonly linked: Linked;
  readonly entries: readonly TaskEntry[];
  /** The tools as they were read last, if they were. */
  readonly tools: ToolList | undefined;
  /** The connections that the server could not make ready, by ID. */
  readonly unbuilt: readonly string[];
}

/** Whether a tool only reads, or nothing where that is not known, as until the tools were read. */
export function readOnlyOf({ link: { target } }: EditedTool, tools: ToolList | undefined): boolean | undefined {
  const own = tools?.builtins.find(({ id }) => id === target.id);
  const connection = tools?.connections.find(({ connectionId }) => connectionId === target.id);
  return (own ?? connection?.tools.find(({ name }) => name === target.tool))?.readOnly;
}

function verbOf(tool: EditedTool, tools: ToolList | undefined) {
  const readOnly = readOnlyOf(tool, tools);
  return { writes: readOnly === false, verb: readOnly === undefined ? "" : readOnly ? "Reads, " : "Writes, " };
}

type Described = Pick<CallNode, "sub" | "icon" | "broken">;

const missing: Described = { sub: "Does not exist", icon: "broken" };

/** A tool of a connection, or that there is none such any more where the connections were read. */
function connectionNode({ link: { target } }: EditedTool, verb: string, { linked, unbuilt }: Known): Described {
  const connection = linked.connections?.find(({ connectionId }) => connectionId === target.id);
  if (!connection) {
    return linked.connections ? missing : { sub: "", icon: "conn" };
  }
  const isBroken = unbuilt.includes(connection.connectionId);
  const sub = verb + connection.name + (isBroken ? ", broken" : "");
  return { sub, icon: "conn", ...(isBroken && { broken: true }) };
}

function nodeOf(tool: EditedTool, known: Known): CallNode {
  const { kind, id = "" } = tool.link.target;
  const target = targetName(tool.link, known.linked);
  const { writes, verb } = verbOf(tool, known.tools);
  const node = { target, title: target, ...(writes && { writes: true as const }) };
  if (kind === "builtin") {
    return { ...node, sub: verb ? verb + "built in" : "Built in", icon: "cube", builtIn: true };
  }
  if (kind === "connection") {
    return { ...node, ...connectionNode(tool, verb, known) };
  }
  const task = known.linked.tasks.has(id) && known.entries.find(({ name }) => name === target);
  return task ? { target, title: target, sub: calledText(task), icon: "task", task: target } : { ...node, ...missing };
}

/**
 * What a task may call, one grant for each of its tools in their order: what it leads to, then its alias when that is
 * not the last segment of the name, and the properties it pins.
 */
export function grantsOf(tools: readonly EditedTool[], known: Known): Grant[] {
  const grants = tools.map(tool => {
    const node = nodeOf(tool, known);
    const pinned = Object.keys(tool.with ?? {});
    const line = [
      node.sub,
      tool.alias !== shortName(node.target) && "as " + tool.alias,
      pinned.length > 0 && "Pinned: " + pinned.join(", "),
    ];
    return { tool, node, line: line.filter(Boolean).join(", ") };
  });
  return grants.map(grant => {
    const { title } = grant.node;
    const isAlone = grants.filter(({ node }) => node.title === title).length === 1;
    return { ...grant, name: isAlone ? title : title + " as " + grant.tool.alias };
  });
}
