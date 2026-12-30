import { isScalar, isSeq, type ParsedNode, stringify, type YAMLMap } from "yaml";

import { type Edited, readManifest } from "./document.js";
import { entryLines } from "./grants.js";
import { indentAt, lineBreakOf, lineEnd, withLine } from "./lines.js";

const refusal = "Make this grant in the text of task.yaml, in the Code tab.";

/** A grant to add to a `task.yaml`, with the namespace its binding pins, if it does. */
export interface NewGrant {
  readonly alias: string;
  readonly target: string;
  readonly with?: { readonly namespace: string };
}

/** A text whose `tools` takes entries at the line that starts `at`, their dashes indented by `indent`. */
interface Opened {
  readonly text: string;
  readonly at: number;
  readonly indent: number;
}

/** The text with `tools:` under everything else. */
function withKey(source: string): Opened {
  const text = withLine(source, source.length, "tools:");
  return { text, at: text.length, indent: 2 };
}

/** The text with nothing after `tools:`, whose value there is none or an empty list in flow style. */
function withoutValue(source: string, key: ParsedNode, value: ParsedNode | null): Opened | undefined {
  const [start, end] = value?.range ?? [0, 0];
  const list = source.slice(start, end);
  const indent = indentAt(source, key.range[0]) + 2;
  if (list === "") {
    return { text: source, at: lineEnd(source, key.range[1]), indent };
  }
  const before = source.slice(0, start).trimEnd();
  const text = before + source.slice(end);
  return /^\[\s*\]$/.test(list) ? { text, at: lineEnd(text, before.length), indent } : undefined;
}

/** The text opened for more entries, or none when `tools` holds anything but a block list, an empty one or nothing. */
const openedIn =
  (source: string) =>
  ({ items }: YAMLMap.Parsed): Opened | undefined => {
    const pair = items.find(({ key }) => isScalar(key) && key.value === "tools");
    if (pair === undefined) {
      return withKey(source);
    }
    const { key, value } = pair;
    const last = isSeq(value) && !value.flow ? value.items.at(-1) : undefined;
    if (!isSeq(value) || last === undefined) {
      return withoutValue(source, key, value);
    }
    const indent = indentAt(source, value.range[0]);
    return { text: source, at: lineEnd(source, entryLines(source, indent, last.range[0]).end), indent };
  };

/** A text as a YAML scalar on one line, quoted only where it would read as something else, such as a number. */
const scalar = (text: string) => stringify(text, { schema: "core", lineWidth: 0, blockQuote: false }).trimEnd();

const entryOf = ({ alias, target, with: pins }: NewGrant) => [
  "- alias: " + scalar(alias),
  "  target: " + scalar(target),
  ...(pins === undefined ? [] : ["  with:", "    namespace: " + scalar(pins.namespace)]),
];

/**
 * The text of a `task.yaml` with `grants` after the last entry of `tools`, in block style at the list's indent, once it
 * reads as the file with exactly those added; every other line stays as it was. A file without `tools` gets it at its end.
 */
export function addGrants(source: string, grants: readonly NewGrant[]): Edited {
  const manifest = readManifest(source, openedIn(source));
  if (typeof manifest === "string") {
    return { refusal };
  }
  const { value, part } = manifest;
  const margin = " ".repeat(part.indent);
  const lines = grants.flatMap(entryOf).map(line => margin + line);
  const text = withLine(part.text, part.at, lines.join(lineBreakOf(source)));
  const read = readManifest(text, openedIn(text));
  const tools = [...((value.tools ?? []) as unknown[]), ...grants];
  return typeof read === "object" && JSON.stringify(read.value) === JSON.stringify({ ...value, tools })
    ? { text }
    : { refusal };
}

/** A grant as a `task.yaml` holds it, with the names of the properties its `with` pins, sorted, when it pins any. */
interface HeldGrant extends Pick<NewGrant, "alias" | "target"> {
  readonly pinned?: string[];
}

const isGrant = (entry: unknown): entry is Pick<NewGrant, "alias" | "target"> & { readonly with?: unknown } =>
  typeof entry === "object" &&
  entry !== null &&
  "alias" in entry &&
  typeof entry.alias === "string" &&
  "target" in entry &&
  typeof entry.target === "string";

function heldGrant({ alias, target, with: pins }: { alias: string; target: string; with?: unknown }): HeldGrant {
  const pinned = typeof pins === "object" && pins !== null && !Array.isArray(pins) ? Object.keys(pins).sort() : [];
  return { alias, target, ...(pinned.length > 0 && { pinned }) };
}

/** The grants a `task.yaml` holds, or nothing for a text that is no manifest or whose `tools` is no list. */
export function grantsIn(source: string): HeldGrant[] | undefined {
  const manifest = readManifest(source, mapping => mapping);
  const tools = typeof manifest === "string" ? undefined : (manifest.value.tools ?? []);
  return Array.isArray(tools) ? tools.filter(isGrant).map(heldGrant) : undefined;
}
