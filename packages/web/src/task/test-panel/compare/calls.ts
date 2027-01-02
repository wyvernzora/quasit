import { callName, outcomeLine } from "../../../trace/call-facts.js";
import { endedText, runError } from "../../../trace/failure.js";
import { shortName } from "../../../tasks/sets.js";
import { type Call, callTree } from "../../../trace/call-tree.js";
import { sameJson } from "../../../workflow/config/conflict.js";

import { modeWord } from "./outcome.js";
import type { Compared } from "./rows.js";

/** A cell of a call: the row it is in, what it shows, and how it ended, which two calls are compared by. */
interface Side {
  readonly label: string;
  readonly text: string;
  readonly end: readonly unknown[];
}

/**
 * A test's calls by their path of targets from the root and their position among the calls of the same path, each
 * with that path as the run page names its targets, a task by its last segment; below the root, a call shows its
 * mode, then its output in brief or how it failed, when the result tree's line under the call shows either. A run that failed before any call shows how in the root's row,
 * as its result does, and ended with its status and error.
 */
export function callsOf({ answer, pinned }: Compared) {
  const calls = new Map<string, Side>();
  const seen = new Map<string, number>();
  const walk = (call: Call, path: string, label: string, depth: number) => {
    const position = seen.get(path) ?? 0;
    seen.set(path, position + 1);
    const line = outcomeLine(call);
    const text = depth ? modeWord(call, pinned) + (line ? ": " + line : "") : line;
    calls.set(path + "\n" + String(position), {
      label,
      text,
      end: [call.status, call.error, call.errorText, call.output?.value],
    });
    for (const child of call.children) {
      const inner = depth ? path + " › " + child.name : child.name;
      const named = depth ? label + " › " + callName(child) : callName(child);
      walk(child, inner, named, depth + 1);
    }
  };
  const { run, events } = answer;
  const roots = callTree(events, run.status);
  for (const root of roots) {
    walk(root, root.name, callName(root), 0);
  }
  const error = runError(events, roots);
  if (!roots.length) {
    const text = error === undefined ? "" : endedText(error);
    calls.set(run.task + "\n0", { label: shortName(run.task), text, end: [run.status, error] });
  }
  return calls;
}

export const missing = "Not called";

/** Whether two calls ended alike: the same status and the same output or error. */
export const same = (x: Side | undefined, y: Side | undefined) =>
  x !== undefined && y !== undefined && sameJson(x.end, y.end);
