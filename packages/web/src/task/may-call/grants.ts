import { callNode, type Known } from "../../tasks/call-nodes.js";
import type { TaskEntry } from "../../tasks/entries.js";
import type { CallNode } from "../../tasks/may-call.js";

import type { Calls } from "./calls.js";

/** One grant of a task: what it calls, and the line under its name. */
export interface Grant {
  /** The name the task calls it by, which no other of its grants has. */
  readonly alias: string;
  readonly node: CallNode;
  readonly line: string;
  readonly uncalled: boolean;
}

type Binding = TaskEntry["tools"][number];

/** A target that is not known yet, or does not exist, is told as such first. */
const isUncalled = ({ sub }: CallNode, alias: string, calls: Calls) =>
  calls !== "reading" && calls.never.has(alias) && sub !== "" && sub !== "Does not exist";

function grantOf({ alias, target, pinned = [] }: Binding, known: Known, calls: Calls): Grant {
  const node = callNode(target, known);
  const uncalled = isUncalled(node, alias, calls);
  const line = [
    uncalled ? "Granted, never called" : node.sub,
    alias !== target.slice(target.lastIndexOf("/") + 1) && "as " + alias,
    pinned.length > 0 && "Pinned: " + pinned.join(", "),
  ];
  return { alias, node, line: line.filter(Boolean).join(", "), uncalled };
}

/**
 * What a task may call, one grant per binding in the manifest's order: what its target is, or that the task never calls
 * it; then its alias when that is not the target's last segment, and the properties it pins.
 */
export const grantsOf = (task: TaskEntry, known: Known, calls: Calls) =>
  task.tools.map(binding => grantOf(binding, known, calls));

/** How many of the grants are never called, in words, or none. */
export function neverCalledText(grants: readonly Pick<Grant, "uncalled">[]) {
  const count = grants.filter(({ uncalled }) => uncalled).length;
  return count === 0 ? undefined : String(count) + " never called";
}
