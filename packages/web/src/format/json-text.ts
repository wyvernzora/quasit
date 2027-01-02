import { jsonLines } from "./json-lines.js";

/** How many entries of an object or array a line shows before `…`. */
const shownEntries = 2;

/**
 * A recorded value in one line, bounded however deep or wide it is: an object's first two fields, an array's first
 * two members in brackets, with an array's members shown two levels down and any other object or array below the top
 * as `{…}` or `[…]`.
 */
export function inlineJson(value: unknown): string {
  const text = (item: unknown, depth: number): string => {
    if (typeof item !== "object" || item === null) {
      return item === undefined ? "null" : JSON.stringify(item);
    }
    const list = Array.isArray(item);
    const keys = Object.keys(item);
    if (!keys.length) {
      return list ? "[]" : "{}";
    }
    if (depth > (list ? 1 : 0)) {
      return list ? "[…]" : "{…}";
    }
    return entriesText(keys, list, key => text((item as Record<string, unknown>)[key], depth + 1));
  };
  return text(value, 0);
}

/** An object's first fields or an array's first members, each shown by `inner`, then `…` for the rest. */
function entriesText(keys: readonly string[], list: boolean, inner: (key: string) => string) {
  const entries = keys.slice(0, shownEntries).map(key => {
    const shown = inner(key);
    return list ? shown : key + ": " + shown;
  });
  const all = entries.join(", ") + (keys.length > shownEntries ? ", …" : "");
  return list ? "[" + all + "]" : all;
}

/** A recorded value as indented text, line for line as `jsonLines` prints it, so it is bounded at `maxDepth`. */
export const jsonText = (value: unknown) =>
  jsonLines(value)
    .map(line => "  ".repeat(line.depth) + line.key + line.value + line.comma)
    .join("\n");
