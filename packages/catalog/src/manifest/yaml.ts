import { parseDocument, type YAMLError } from "yaml";

import type { Json } from "@quasit/core";

/** Name the problem by its code and position. The library's message quotes the offending lines. */
function yamlError({ code, linePos }: YAMLError) {
  const position = linePos ? ` at line ${String(linePos[0].line)}, column ${String(linePos[0].col)}` : "";
  return new Error(`Invalid YAML (${code})${position}`);
}

function isJson(value: unknown): value is Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  if (typeof value !== "object") {
    return Number.isFinite(value);
  }
  if (Array.isArray(value)) {
    return value.every(isJson);
  }
  return Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every(isJson);
}

/** Parse one YAML document with unique text keys, no aliases and no custom tags into JSON. */
export function parseYaml(source: string): Json {
  const document = parseDocument(source, { stringKeys: true, schema: "core", resolveKnownTags: false });
  const problem = document.errors[0] ?? document.warnings[0];
  if (problem) {
    throw yamlError(problem);
  }
  const value: unknown = document.toJS({ maxAliasCount: 0 });
  if (!isJson(value)) {
    throw new Error("Expected JSON-compatible YAML with finite numbers");
  }
  return value;
}
