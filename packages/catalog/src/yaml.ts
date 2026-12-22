import { parseDocument, type YAMLError } from "yaml";

import type { Json } from "@quasit/core";

/** Name the problem by its code and position. The library's message quotes the offending lines. */
function invalid({ code, linePos }: YAMLError) {
  const at = linePos ? ` at line ${String(linePos[0].line)}, column ${String(linePos[0].col)}` : "";
  return new Error(`Invalid YAML (${code})${at}`);
}

function json(value: unknown): value is Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value !== "object") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(json);
  return Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every(json);
}

/** Parse one YAML document with unique text keys, no aliases and no custom tags into JSON. */
export function parseYaml(source: string): Json {
  const document = parseDocument(source, { stringKeys: true, schema: "core", resolveKnownTags: false });
  const problem = document.errors[0] ?? document.warnings[0];
  if (problem) throw invalid(problem);
  const value: unknown = document.toJS({ maxAliasCount: 0 });
  if (!json(value)) throw new Error("Expected JSON-compatible YAML with finite numbers");
  return value;
}
