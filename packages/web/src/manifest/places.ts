import { isScalar, type Pair, type ParsedNode, type YAMLMap } from "yaml";

import { indentAt, lineEnd } from "./lines.js";

/** The two schemas of a task's contract, by their keys in a `task.yaml`. */
export const schemaKeys = ["input", "output"] as const;

export type SchemaKey = (typeof schemaKeys)[number];

/** Where the YAML of a key is: beside the key, or on the lines below it. */
export interface Place {
  readonly text: string;
  readonly beside: boolean;
  /** Where the key's colon ends. */
  readonly from: number;
  /** What the key's line has after the colon without the YAML: an anchor, a comment. */
  readonly head: string;
  readonly start: number;
  readonly end: number;
  /** Where the line after the YAML starts. */
  readonly until: number;
  readonly indent: number;
}

/** The place of each key the file has. */
type Places = Partial<Record<SchemaKey, Place>>;

type ParsedPair = Pair<ParsedNode, ParsedNode | null>;

/** The lines of `text`, each without its first `indent` spaces or as many as it has. */
export const outdented = (text: string, indent: number) =>
  text
    .split(/\r?\n/)
    .map(line => line.replace(new RegExp("^ {0," + String(indent) + "}"), ""))
    .join("\n");

/** Where the text of a node ends, without the blank lines that a block's range takes in. */
const endOf = (source: string, [start, end]: ParsedNode["range"]) => start + source.slice(start, end).trimEnd().length;

/** Where a block on lines of its own ends, without the comments after it, all of which its range may take in. */
function blockEnd(source: string, [start, end]: ParsedNode["range"]) {
  const block = source.slice(start, end).replace(/(?:\n[ \t\r]*(?:#[^\n]*)?)+$/, "");
  return lineEnd(source, start + block.length - 1);
}

/** The end of the comments that follow a schema's last line at `at` and are indented as its own. */
function commentsEnd(source: string, at: number, indent: number) {
  const comments = new RegExp("(?:(?:[ \\t]*\\r?\\n)* {" + String(indent) + ",}#[^\\n]*(?:\\n|$))*", "y");
  comments.lastIndex = at;
  return at + (comments.exec(source)?.[0].length ?? 0);
}

function placeBeside(source: string, from: number, indent: number, range: ParsedNode["range"]): Place {
  const [start] = range;
  const end = endOf(source, range);
  const until = lineEnd(source, end);
  const head = source.slice(from, start).trimEnd() + source.slice(end, until).trimEnd();
  return { text: outdented(source.slice(start, end), indent), beside: true, from, head, start, end, until, indent };
}

function placeBelow(source: string, from: number, indent: number, range: ParsedNode["range"]): Place {
  const start = lineEnd(source, from);
  const place = { beside: false, from, head: source.slice(from, start).trimEnd(), start, indent };
  if (range[0] === range[1]) {
    return { ...place, text: "", end: start, until: start };
  }
  const own = indentAt(source, range[0]);
  const until = commentsEnd(source, blockEnd(source, range), Math.max(own, indent - 1));
  const text = outdented(source.slice(start, until).replace(/\r?\n$/, ""), own);
  // A list may stand no deeper than its key, where nothing else can.
  return { ...place, text, end: until, until, indent: own > indent - 2 ? own : indent };
}

function placeOf(source: string, { key, value }: ParsedPair): Place | undefined {
  const colon = /^[ \t]*:/.exec(source.slice(key.range[1]));
  if (colon === null) {
    return undefined;
  }
  const from = key.range[1] + colon[0].length;
  const range = value?.range ?? [from, from, from];
  const isBelow = range[0] === range[1] || range[0] >= lineEnd(source, from);
  return (isBelow ? placeBelow : placeBeside)(source, from, indentAt(source, key.range[0]) + 2, range);
}

/** The places in a manifest, or none when it is a flow mapping or has a key in another form than `key:`. */
export const placesIn =
  (source: string) =>
  ({ flow, items }: YAMLMap.Parsed): Places | undefined => {
    const places: Places = {};
    for (const name of schemaKeys) {
      const pair = items.find(({ key }) => isScalar(key) && key.value === name);
      const place = pair && placeOf(source, pair);
      if (flow || (pair && !place)) {
        return undefined;
      }
      if (place) {
        places[name] = place;
      }
    }
    return places;
  };
