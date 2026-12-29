import { isMap, isScalar, type Pair, type ParsedNode, type YAMLMap } from "yaml";

import { type Edited, readManifest, unreadable } from "./document.js";

const limitKeys = [
  "timeoutMs",
  "maxDepth",
  "maxConcurrency",
  "maxToolCalls",
  "maxModelRequests",
  "maxTokens",
  "maxBytes",
] as const;

/** A limit that a `task.yaml` may set. */
export type LimitKey = (typeof limitKeys)[number];

/** The limits a `task.yaml` sets, in its order. */
export type Limits = ReadonlyMap<LimitKey, number>;

const refusals = {
  ...unreadable,
  part: "This task.yaml has no limits that can be changed here. Edit it in the Code tab.",
} as const;

/** One limit, and where in the text its key starts and its number stands. */
interface Amount {
  readonly key: LimitKey;
  readonly amount: number;
  readonly start: number;
  readonly number: readonly [start: number, end: number];
}

/** Where the key `limits` starts, 0 when the file has none, and each limit under it. */
interface Block {
  readonly start: number;
  readonly amounts: readonly Amount[];
}

type ParsedPair = Pair<ParsedNode, ParsedNode | null>;

const isLimitKey = (key: unknown): key is LimitKey => limitKeys.some(each => each === key);

const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function amountIn({ key, value: node }: ParsedPair): Amount | undefined {
  if (!isScalar(key) || !isLimitKey(key.value) || !isScalar(node) || !isAmount(node.value) || node.anchor) {
    return undefined;
  }
  const [start, end] = node.range;
  return { key: key.value, amount: node.value, start: key.range[0], number: [start, end] };
}

/** The limits of a manifest, or none when they are not a plain block mapping of the keys to whole numbers. */
function limitsIn({ items }: YAMLMap.Parsed): Block | undefined {
  const pair = items.find(({ key }) => isScalar(key) && key.value === "limits");
  if (pair === undefined) {
    return { start: 0, amounts: [] };
  }
  if (!isMap(pair.value) || pair.value.flow || pair.value.anchor) {
    return undefined;
  }
  const amounts = pair.value.items.map(amountIn).filter(amount => amount !== undefined);
  return amounts.length === pair.value.items.length ? { start: pair.key.range[0], amounts } : undefined;
}

const lineStart = (source: string, at: number) => source.slice(0, at).lastIndexOf("\n") + 1;

/** Where the line after the one `at` is on starts, or the end of a text whose last line it is. */
function lineEnd(source: string, at: number) {
  const feed = source.indexOf("\n", at);
  return feed === -1 ? source.length : feed + 1;
}

/** Take out the lines from the one `start` is on to the one `end` is on; a text without a final line break keeps none. */
function withoutLines(source: string, start: number, end: number) {
  const before = source.slice(0, lineStart(source, start));
  const after = lineEnd(source, end);
  const unended = after === source.length && !source.endsWith("\n");
  return (unended ? before.replace(/\r?\n$/, "") : before) + source.slice(after);
}

/** Put `line` in at the line that starts `at`, or after a last line without a line break, then without one itself. */
function withLine(source: string, at: number, line: string) {
  const lineBreak = /\r?\n/.exec(source)?.[0] ?? "\n";
  const before = source.slice(0, at);
  return before + (before.endsWith("\n") ? line + lineBreak : lineBreak + line) + source.slice(at);
}

function withNewLimit(source: string, last: Amount | undefined, limit: string) {
  if (last === undefined) {
    const opened = withLine(source, source.length, "limits:");
    return withLine(opened, opened.length, "  " + limit);
  }
  const indentation = /^ */.exec(source.slice(lineStart(source, last.start)))?.[0] ?? "";
  return withLine(source, lineEnd(source, last.number[1]), indentation + limit);
}

function edit(source: string, { start, amounts }: Block, key: LimitKey, amount: number | undefined) {
  const old = amounts.find(each => each.key === key);
  if (amount !== undefined) {
    return old === undefined
      ? withNewLimit(source, amounts.at(-1), key + ": " + String(amount))
      : source.slice(0, old.number[0]) + String(amount) + source.slice(old.number[1]);
  }
  if (old === undefined) {
    return source;
  }
  const rest = withoutLines(source, old.start, old.number[1]);
  return amounts.length > 1 ? rest : withoutLines(rest, start, start);
}

/** The JSON of the manifest `value` with one limit changed, which leaves out what is `undefined`. */
function expected(value: Readonly<Record<string, unknown>>, key: LimitKey, amount: number | undefined) {
  const limits: Record<string, unknown> = { ...(value.limits as object | undefined), [key]: amount };
  const isEmpty = Object.values(limits).every(each => each === undefined);
  return JSON.stringify({ ...value, limits: isEmpty ? undefined : limits });
}

/** The limits in the text of a `task.yaml`, none of them when it sets none, or why `setLimit` would not change them. */
export function limitsOf(source: string): { readonly limits: Limits } | { readonly refusal: string } {
  const manifest = readManifest(source, limitsIn);
  return typeof manifest === "string"
    ? { refusal: refusals[manifest] }
    : { limits: new Map(manifest.part.amounts.map(({ key, amount }) => [key, amount])) };
}

/**
 * Set one limit in the text of a `task.yaml`, or take it out when `amount` is none, and `limits` with its last one.
 * Every other byte stays as it was, but for a comment on a line that is taken out. A limit the file does not have goes
 * under the last it has, or under a new `limits` at the end of the file.
 */
export function setLimit(source: string, key: LimitKey, amount: number | undefined): Edited {
  const manifest = readManifest(source, limitsIn);
  if (typeof manifest === "string") {
    return { refusal: refusals[manifest] };
  }
  const text = edit(source, manifest.part, key, amount);
  const read = readManifest(text, limitsIn);
  return typeof read === "object" && JSON.stringify(read.value) === expected(manifest.value, key, amount)
    ? { text }
    : { refusal: refusals.part };
}
