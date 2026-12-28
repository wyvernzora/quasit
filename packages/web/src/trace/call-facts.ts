import type { IconName } from "../controls/icons.js";
import { type JsonPath, payloadShown } from "../format/json-lines.js";
import { inlineJson } from "../format/json-text.js";
import { shortName } from "../tasks/sets.js";

import type { Call } from "./call-tree.js";

/** The icon of what a call targets: a model for an inference task, braces for a task, a cube for the server's own tool and a plug for a connection's. */
export function callKind(call: Call): IconName {
  if (call.driver === "inference") return "model";
  if (call.task) return "task";
  return call.driver === "host" ? "cube" : "conn";
}

/**
 * Whether a call writes: a call to a server or connection tool that did not declare that it only reads. A call a test
 * run answered from a pin or a mock, or refused, reached no tool and wrote nothing.
 */
export const writes = (call: Call) => !call.task && !call.readOnly && (call.mode === undefined || call.mode === "live");

/** A call's target as the run page names it: a task by its last segment, a tool by its whole name. */
export const callName = (call: Call) => (call.task ? shortName(call.name) : call.name);

/** The connection a tool call went to: its name's first segment. */
export const connectionOf = (call: Call) => call.name.split("/")[0] ?? call.name;

/** What the selected call's panel says of a write: that it completed, or that it did not. */
export function writeNote(call: Call) {
  if (!writes(call)) return undefined;
  return call.status === "succeeded"
    ? "This call wrote to " + connectionOf(call) + ", and it completed."
    : "This call writes to " + connectionOf(call) + ". It did not complete.";
}

const every = (calls: readonly Call[]): Call[] => calls.flatMap(call => [call, ...every(call.children)]);

/** Names in words: "a", "a and b", "a, b and c". */
export function listed(names: readonly string[]) {
  return names.length < 2 ? (names[0] ?? "") : names.slice(0, -1).join(", ") + " and " + (names.at(-1) ?? "");
}

/**
 * The banner over a failed run that a write completed in before it failed: the tools that wrote, each named once. It
 * cannot say what a write changed. Undefined for a run that did not fail or wrote nothing.
 */
export function writeBanner(roots: readonly Call[], status: string) {
  if (status !== "failed") return undefined;
  const wrote = [
    ...new Set(
      every(roots)
        .filter(call => writes(call) && call.status === "succeeded")
        .map(call => call.name),
    ),
  ];
  if (!wrote.length) return undefined;
  return "This run failed after a write had completed. " + listed(wrote) + " completed. The failure did not undo it.";
}

/** A value in a line, as `inlineJson` prints it; nothing for no value. */
export const brief = (value: unknown, redacted: readonly JsonPath[] = []) =>
  value === undefined ? "" : inlineJson(value, redacted);

/** How a call failed: its error code and, when its tool reported one, its error text; none for a call that did not. */
export function failureText(call: Call) {
  if (call.status === "succeeded" || call.status === "running") return undefined;
  if (call.error !== undefined && call.errorText !== undefined) return call.error + ": " + call.errorText;
  return call.errorText ?? call.error;
}

/**
 * The line under a call's name in the tree: its output in brief with what the capture policy hid marked, nothing when
 * it recorded none, that it runs, or how it failed.
 */
export function outcomeLine(call: Call) {
  if (call.status === "succeeded") {
    const shown = payloadShown(call.output);
    return "none" in shown ? "" : brief(shown.value, shown.redacted);
  }
  if (call.status === "running") return "running…";
  return call.errorText ?? call.error ?? "";
}

/** The calls of a tree in the order they are listed, each with its depth. */
export function flatCalls(roots: readonly Call[], depth = 0): { readonly call: Call; readonly depth: number }[] {
  return roots.flatMap(call => [{ call, depth }, ...flatCalls(call.children, depth + 1)]);
}

/** The row a key moves to in the tree: Up and Down by one, Home and End to the ends; undefined for any other key. */
export function treeMove(rows: number, index: number, key: string) {
  if (key === "Home") return 0;
  if (key === "End") return rows - 1;
  if (key === "ArrowDown") return Math.min(rows - 1, index + 1);
  if (key === "ArrowUp") return Math.max(0, index - 1);
  return undefined;
}
