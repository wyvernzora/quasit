import type { Payload, TokenUsage } from "@quasit/api";

import { connectionOf } from "../trace/call-facts.js";
import { isHidden, type JsonPath, maxDepth, payloadShown } from "../format/json-lines.js";
import type { Call } from "../trace/call-tree.js";

const number = (value: number | undefined) => (value === undefined ? "—" : value.toLocaleString("en-US"));

/**
 * The tokens an inference call reported, as the design's table lists them: new input is the uncached input, cached
 * input what was read from and written to the cache, the answer the output without its reasoning, and the total as
 * reported. A count the report left out reads as a dash.
 */
export function tokenRows(usage: TokenUsage): (readonly [string, string])[] {
  const { input, output, cacheRead, cacheWrite, reasoning, totalTokens } = usage;
  const cached = cacheRead === undefined && cacheWrite === undefined ? undefined : (cacheRead ?? 0) + (cacheWrite ?? 0);
  return [
    ["New input", number(input)],
    ["Cached input", number(cached)],
    ["Reasoning", number(reasoning)],
    ["Answer", number(output === undefined ? undefined : output - (reasoning ?? 0))],
    ["Total", number(totalTokens)],
  ];
}

/** The heading over the tokens, which says when the call reported only part of its usage, so the figures fall short. */
export const tokensTitle = (usage: TokenUsage) => (usage.complete ? "Tokens" : "Tokens (incomplete)");

const drivers: Readonly<Record<string, string>> = { mcp: "MCP", http: "HTTP" };

/** What a tool is, in words: the server's own, or a connection's by its driver. */
export function toolLabel(call: Call) {
  if (call.driver === "host") {
    return "Built-in tool";
  }
  return (drivers[call.driver] ?? call.driver) + " tool of " + connectionOf(call);
}

/**
 * A recorded value's shape as a type: an object's fields with the types of their values, an array's distinct member
 * types, a hidden value as such wherever it is, and an object or array `maxDepth` levels down as `…`.
 */
function shape(value: unknown, hidden: readonly JsonPath[], path: JsonPath = []): string {
  if (isHidden(hidden, path)) {
    return "redacted";
  }
  if (path.length >= maxDepth && typeof value === "object" && value !== null) {
    return "…";
  }
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return arrayShape(value, hidden, path);
  }
  if (typeof value !== "object") {
    return typeof value;
  }
  return objectShape(value as Record<string, unknown>, hidden, path);
}

function arrayShape(value: readonly unknown[], hidden: readonly JsonPath[], path: JsonPath) {
  const members = [...new Set(value.map((item, index) => shape(item, hidden, [...path, String(index)])))];
  if (!members.length) {
    return "[]";
  }
  return (members.length === 1 ? (members[0] ?? "") : "(" + members.join(" | ") + ")") + "[]";
}

function objectShape(value: Record<string, unknown>, hidden: readonly JsonPath[], path: JsonPath) {
  const fields = Object.entries(value).map(([key, item]) => key + ": " + shape(item, hidden, [...path, key]));
  return fields.length ? "{ " + fields.join("; ") + " }" : "{}";
}

/** A payload's shape, "redacted" for one hidden whole, or a dash for none recorded. */
function recorded(payload: Payload | undefined) {
  const shown = payloadShown(payload);
  return "none" in shown ? "—" : shape(shown.value, shown.redacted);
}

/**
 * A tool call's three-line signature, from what the trace has: what the tool is, that it reads when it declared so and
 * writes otherwise, and the shapes of the input and output the call recorded, with what the capture policy hid named
 * so, and a dash for one it has none of.
 */
export function toolSignature(call: Call) {
  return [
    "// " + toolLabel(call) + ", " + (call.readOnly ? "reads" : "writes"),
    "input:  " + recorded(call.input),
    "output: " + recorded(call.status === "succeeded" ? call.output : undefined),
  ];
}
