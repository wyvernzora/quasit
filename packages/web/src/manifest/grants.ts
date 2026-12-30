import { isScalar, isSeq, type YAMLMap } from "yaml";

import { type Edited, readManifest } from "./document.js";
import { indentAt, lineStart, withoutLines } from "./lines.js";

const refusal = "Remove this grant in the text of task.yaml, in the Code tab.";

/** Where the key `tools` starts, and where each of its entries does after its dash, none of a list in flow style. */
interface List {
  readonly key: number;
  readonly indent: number;
  readonly entries: readonly number[];
}

const listIn =
  (source: string) =>
  ({ items }: YAMLMap.Parsed): List | undefined => {
    const pair = items.find(({ key }) => isScalar(key) && key.value === "tools");
    if (pair === undefined) {
      return { key: 0, indent: 0, entries: [] };
    }
    const { key, value } = pair;
    if (!isSeq(value)) {
      return undefined;
    }
    const entries = value.flow ? [] : value.items.map(({ range }) => range[0]);
    return { key: key.range[0], indent: indentAt(source, value.range[0]), entries };
  };

/** The lines of the entry `at` of a list indented by `indent`: its dash's, and every one below that is indented deeper. */
export function entryLines(source: string, indent: number, at: number) {
  const margin = " ".repeat(indent);
  const start = source.lastIndexOf("\n" + margin + "-", at) + 1;
  const lines = new RegExp("[^\\n]*(?:\\n(?:[ \\t]*\\r?\\n)*" + margin + " +[^\\s][^\\n]*)*", "y");
  lines.lastIndex = start;
  return { start, end: start + (lines.exec(source)?.[0].length ?? 0) };
}

/** The text without the lines of the entry `at`, and without the comments right above its dash at the dash's indent. */
function withoutEntry(source: string, indent: number, at: number) {
  const margin = " ".repeat(indent);
  const { start: dash, end } = entryLines(source, indent, at);
  let start = dash;
  while (source.startsWith(margin + "#", lineStart(source, start - 1))) {
    start = lineStart(source, start - 1);
  }
  return withoutLines(source, start, end);
}

const aliasOf = (entry: unknown) =>
  typeof entry === "object" && entry !== null && "alias" in entry && typeof entry.alias === "string"
    ? entry.alias
    : undefined;

const targetOf = (entry: unknown) =>
  typeof entry === "object" && entry !== null && "target" in entry ? entry.target : undefined;

/** A grant's removal, with the target the file gives its alias, which a list read before an edit may not have. */
export type Removal = Edited & { readonly target: unknown };

/** The text without the grant at `index` of `tools`, once it reads as the file with that one alone gone. */
function removed(source: string, value: Readonly<Record<string, unknown>>, list: List, index: number): Edited {
  const at = list.entries[index];
  if (at === undefined) {
    return { refusal };
  }
  const rest = withoutEntry(source, list.indent, at);
  const isLast = list.entries.length === 1;
  const text = isLast ? withoutLines(rest, list.key, list.key) : rest;
  const read = readManifest(text, listIn(text));
  const tools = isLast ? undefined : (value.tools as unknown[]).toSpliced(index, 1);
  return typeof read === "object" && JSON.stringify(read.value) === JSON.stringify({ ...value, tools })
    ? { text }
    : { refusal };
}

/**
 * The grants in the text of a `task.yaml` by alias, each with the text without it, `tools` going with the last one, or
 * why it is not taken out here; none at all for a text that is no manifest or whose `tools` is no list. Every other line
 * stays as it was.
 */
export function grantRemovals(source: string): ReadonlyMap<string, Removal> | undefined {
  const manifest = readManifest(source, listIn(source));
  if (typeof manifest === "string") {
    return undefined;
  }
  const { value, part } = manifest;
  const entries = (value.tools ?? []) as unknown[];
  const aliases = entries.map(aliasOf);
  const removals = new Map<string, Removal>();
  aliases.forEach((alias, index) => {
    if (alias !== undefined) {
      const isOnly = aliases.indexOf(alias) === aliases.lastIndexOf(alias);
      const edited = isOnly ? removed(source, value, part, index) : { refusal };
      removals.set(alias, { ...edited, target: targetOf(entries[index]) });
    }
  });
  return removals;
}
