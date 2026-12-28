import { isHidden, type JsonPath, jsonLines } from "./json-lines.js";

/** How many entries of an object or array a line shows before `…`. */
const shownEntries = 2;

/**
 * A recorded value in one line, bounded however deep or wide it is: an object's first two fields, an array's first
 * two members in brackets, with an array's members shown two levels down and any other object or array below the top
 * as `{…}` or `[…]`. A value at one of the `redacted` paths reads as `redacted`, never as the `null` standing in for it.
 */
export function inlineJson(value: unknown, redacted: readonly JsonPath[] = []): string {
  const text = (item: unknown, path: JsonPath): string => {
    if (isHidden(redacted, path)) {
      return "redacted";
    }
    if (typeof item !== "object" || item === null) {
      return item === undefined ? "null" : JSON.stringify(item);
    }
    const list = Array.isArray(item);
    const keys = Object.keys(item);
    if (!keys.length) {
      return list ? "[]" : "{}";
    }
    if (path.length > (list ? 1 : 0)) {
      return list ? "[…]" : "{…}";
    }
    return entriesText(keys, list, key => text((item as Record<string, unknown>)[key], [...path, key]));
  };
  return text(value, []);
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

/**
 * A recorded value as indented text, line for line as `jsonLines` prints it, so it is bounded at `maxDepth` and a value
 * at one of the `redacted` paths reads as `redacted`.
 */
export const jsonText = (value: unknown, redacted: readonly JsonPath[] = []) =>
  jsonLines(value, redacted)
    .map(line => "  ".repeat(line.depth) + line.key + (line.redacted ? "redacted" : line.value) + line.comma)
    .join("\n");
