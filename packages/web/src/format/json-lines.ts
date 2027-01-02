/** One line of a JSON value as the console's design prints it: its depth, key, value and the comma after it. */
export interface JsonLine {
  readonly depth: number;
  readonly key: string;
  readonly value: string;
  readonly comma: string;
  /** The value is the empty string, which the view marks. */
  readonly empty: boolean;
  /** The value nests deeper than the print goes, so its entries are left out, which the view marks. */
  readonly deep: boolean;
}

/** How many levels deep a value is printed, so a value nested thousands deep cannot overflow the stack. */
export const maxDepth = 100;

/**
 * A JSON value printed as the design prints one: each scalar on its own line after its key, an object's or array's
 * entries one level deeper between its brackets, an empty one as `{}` or `[]`. Every text comes from `JSON.stringify`,
 * so `""`, `null` and the rest read as themselves. An object or array `maxDepth` levels down is printed as `{…}` or
 * `[…]` and marked.
 */
export function jsonLines(value: unknown): JsonLine[] {
  const lines: JsonLine[] = [];
  const add = (key: string | undefined, item: unknown, depth: number, last: boolean) => {
    const line = lineStart(key, depth, last);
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
      add(list ? undefined : name, inner, depth + 1, index === entries.length - 1);
    });
    lines.push({ ...line, key: "", value: list ? "]" : "}" });
  };
  add(undefined, value, 0, true);
  return lines;
}

/** A line's depth, key and comma, nothing marked. */
const lineStart = (key: string | undefined, depth: number, last: boolean) => ({
  depth,
  key: key === undefined ? "" : JSON.stringify(key) + ": ",
  comma: last ? "" : ",",
  empty: false,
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
