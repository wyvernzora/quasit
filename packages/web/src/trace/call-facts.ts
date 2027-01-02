import type { IconName } from "../controls/icons.js";
import { inlineJson } from "../format/json-text.js";

import type { Call } from "./call-tree.js";

/** The icon of what a call targets: a model for an inference task, braces for a task, a cube for the server's own tool and a plug for a connection's. */
export function callKind(call: Call): IconName {
  if (call.driver === "inference") {
    return "model";
  }
  if (call.task) {
    return "task";
  }
  return call.driver === "host" ? "cube" : "conn";
}

/** The connection a tool call went to: its name's first segment. */
export const connectionOf = (call: Call) => call.name.split("/")[0] ?? call.name;

/** A value in a line, as `inlineJson` prints it; nothing for no value. */
export const brief = (value: unknown) => (value === undefined ? "" : inlineJson(value));

/** How a call failed: its error code and, when its tool reported one, its error text; none for a call that did not. */
export function failureText(call: Call) {
  if (call.status === "succeeded" || call.status === "running") {
    return undefined;
  }
  if (call.error !== undefined && call.errorText !== undefined) {
    return call.error + ": " + call.errorText;
  }
  return call.errorText ?? call.error;
}

/**
 * The line under a call's name in the tree: its output in brief, nothing when it recorded none, that it runs, or how it
 * failed.
 */
export function outcomeLine(call: Call) {
  if (call.status === "succeeded") {
    return brief(call.output?.value);
  }
  if (call.status === "running") {
    return "running…";
  }
  return call.errorText ?? call.error ?? "";
}
