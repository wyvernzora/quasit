import type { Call } from "../../../trace/call-tree.js";

/**
 * A call's mode in a test, in the console's word: how the panel had it answered, or how the trace says it was made. A
 * target that was pinned to one answer was sent as a fixed one, so the trace tells its calls as mocked.
 */
export function modeWord({ name, mode = "live" }: Pick<Call, "name" | "mode">, pinned: ReadonlySet<string>) {
  const shown = mode === "mocked" && pinned.has(name) ? "pinned" : mode;
  return shown.charAt(0).toUpperCase() + shown.slice(1);
}
