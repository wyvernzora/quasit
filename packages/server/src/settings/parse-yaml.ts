import { parseDocument, type YAMLError } from "yaml";

import type { Json } from "@quasit/core";

/** Name the problem by its code and position. The library's message quotes the offending lines. */
function invalid({ code, linePos }: YAMLError) {
  const at = linePos ? ` at line ${String(linePos[0].line)}, column ${String(linePos[0].col)}` : "";
  return new Error(`Invalid YAML (${code})${at}`);
}

/** JSON that survives a round trip: finite numbers, plain objects and arrays of them. */
export function json(value: unknown): value is Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  if (typeof value !== "object") {
    return Number.isFinite(value);
  }
  if (Array.isArray(value)) {
    return value.every(json);
  }
  return Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every(json);
}

/** Accept only JSON-compatible YAML: string keys, core tags, finite numbers and no aliases. */
export function parseYaml(source: string): Json {
  const document = parseDocument(source, { stringKeys: true, schema: "core", resolveKnownTags: false });
  const problem = document.errors[0] ?? document.warnings[0];
  if (problem) {
    throw invalid(problem);
  }
  const value: unknown = document.toJS({ maxAliasCount: 0 });
  if (value === undefined) {
    return null;
  }
  if (!json(value)) {
    throw new Error("Expected JSON-compatible YAML with finite numbers");
  }
  return value;
}
