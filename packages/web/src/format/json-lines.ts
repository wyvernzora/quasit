import type { Payload } from "../trace/payload.js";

/** One line of a JSON value as the console's design prints it: its depth, key, value and the comma after it. */
export interface JsonLine {
  readonly depth: number;
  readonly key: string;
  readonly value: string;
  readonly comma: string;
  /** The value is the empty string, which the view marks. */
  readonly empty: boolean;
  /** The capture policy hid the value here, which the view marks in its place. */
  readonly redacted: boolean;
  /** The value nests deeper than the print goes, so its entries are left out, which the view marks. */
  readonly deep: boolean;
}

/** How many levels deep a value is printed, so a value nested thousands deep cannot overflow the stack. */
export const maxDepth = 100;

/** A path of keys, array indices as decimal strings, as a payload's `redactedPaths` name one. */
export type JsonPath = readonly string[];

/** Whether `path` is one of `paths`. */
export const isHidden = (paths: readonly JsonPath[], path: JsonPath) =>
  paths.some(hidden => hidden.length === path.length && hidden.every((key, index) => key === path[index]));

/**
 * A JSON value printed as the design prints one: each scalar on its own line after its key, an object's or array's
 * entries one level deeper between its brackets, an empty one as `{}` or `[]`. Every text comes from `JSON.stringify`,
 * so `""`, `null` and the rest read as themselves. A value at one of the `redacted` paths is marked in place instead,
 * and an object or array `maxDepth` levels down is printed as `{…}` or `[…]` and marked.
 */
export function jsonLines(value: unknown, redacted: readonly JsonPath[] = []): JsonLine[] {
  const lines: JsonLine[] = [];
  const add = (key: string | undefined, item: unknown, path: JsonPath, last: boolean) => {
    const line = lineStart(key, path.length, last);
    if (isHidden(redacted, path)) {
      lines.push({ ...line, value: "", redacted: true });
      return;
    }
    if (typeof item !== "object" || item === null) {
      lines.push({ ...line, value: item === undefined ? "null" : JSON.stringify(item), empty: item === "" });
      return;
    }
    const list = Array.isArray(item);
    const entries = Object.entries(item as Record<string, unknown>);
    const closed = closedLine(line, list, entries.length);
    if (closed !== undefined) {
      lines.push(closed);
      return;
    }
    lines.push({ ...line, value: list ? "[" : "{", comma: "" });
    entries.forEach(([name, inner], index) => {
      add(list ? undefined : name, inner, [...path, name], index === entries.length - 1);
    });
    lines.push({ ...line, key: "", value: list ? "]" : "}" });
  };
  add(undefined, value, [], true);
  return lines;
}

/** A line's depth, key and comma, nothing marked. */
const lineStart = (key: string | undefined, depth: number, last: boolean) => ({
  depth,
  key: key === undefined ? "" : JSON.stringify(key) + ": ",
  comma: last ? "" : ",",
  empty: false,
  redacted: false,
  deep: false,
});

/** An object or array printed on one line: an empty one, or one nested as deep as the print goes. */
function closedLine(line: Omit<JsonLine, "value">, list: boolean, count: number): JsonLine | undefined {
  if (!count) {
    return { ...line, value: list ? "[]" : "{}" };
  }
  if (line.depth >= maxDepth) {
    return { ...line, value: list ? "[…]" : "{…}", deep: true };
  }
  return undefined;
}

type PayloadShown = { readonly value: unknown; readonly redacted: readonly JsonPath[] } | { readonly none: string };

/**
 * How a recorded payload shows: the value with the paths the capture policy hid in it, a value hidden whole marked in
 * its place, or that nothing was recorded. A recorded `null` is a value like any other.
 */
export function payloadShown(payload: Payload | undefined): PayloadShown {
  if (payload?.redacted) {
    return { value: null, redacted: [[]] };
  }
  if (payload === undefined) {
    return { none: "Nothing was recorded." };
  }
  return { value: payload.value, redacted: payload.redactedPaths ?? [] };
}
