import type { ObjectId } from "../../identity/ids.js";
import { storedTask } from "../stored-task.js";

/** Where the bindings of a task lead, by what is stored with its version. */
export interface TaskLinks {
  /** Each once, as are the built-in tools. */
  readonly calls: readonly ObjectId[];
  readonly builtins: readonly ObjectId[];
  readonly tools: readonly { readonly id: ObjectId; readonly tool: string }[];
}

/** Nothing for bytes that are not those that the snapshot selects. */
export function linksIn(...stored: Parameters<typeof storedTask>): TaskLinks | undefined {
  const targets = storedTask(...stored)?.tools.map(({ link }) => link.target);
  if (!targets) {
    return undefined;
  }
  const idsOf = (kind: "task" | "builtin") => [
    ...new Set(targets.flatMap(target => (target.kind === kind ? [target.id] : []))),
  ];
  const tools = targets.flatMap(target => (target.kind === "connection" ? [{ id: target.id, tool: target.tool }] : []));
  return { calls: idsOf("task"), builtins: idsOf("builtin"), tools };
}
