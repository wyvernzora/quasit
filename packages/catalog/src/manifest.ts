import { parseDocument, type YAMLError } from "yaml";

import type { Json, JsonObject, TaskFormat } from "@quasit/core";

import { fields, name, schema, text } from "./fields.js";
import { bindings, limits, triggers } from "./requests.js";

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

export function parseManifest(source: string, directory: string, formats: Readonly<Record<string, TaskFormat>>) {
  const document = parseDocument(source, { stringKeys: true, schema: "core", resolveKnownTags: false });
  const problem = document.errors[0] ?? document.warnings[0];
  if (problem) throw invalid(problem);
  const value: unknown = document.toJS({ maxAliasCount: 0 });
  if (!json(value)) throw new Error("Expected JSON-compatible YAML with finite numbers");
  const common = ["name", "description", "driver", "input", "output", "tools", "limits", "triggers"];
  const names = Object.keys(formats);
  const data = fields(value, "manifest", [...common, ...names.flatMap(id => formats[id]?.keys ?? [])]);
  const driver = data.driver;
  const format = typeof driver === "string" && Object.hasOwn(formats, driver) ? formats[driver] : undefined;
  if (typeof driver !== "string" || !format) throw new Error("Expected " + names.join(" or ") + " at /driver");
  const keys = format.keys ?? [];
  fields(data, "manifest", [...common, ...keys]);
  const manifest = {
    name: name(data.name === undefined ? directory : data.name, "/name"),
    description: text(data.description, "/description"),
    driver,
    input: schema(data.input, "/input"),
    output: schema(data.output, "/output"),
    ...(data.tools !== undefined && { tools: bindings(data.tools) }),
    ...(data.limits !== undefined && { limits: limits(data.limits) }),
    ...(data.triggers !== undefined && { triggers: triggers(data.triggers) }),
  };
  // Only the manifest's own entries on a null prototype, so an unset key reads undefined and __proto__ stays data.
  const entries = Object.fromEntries(Object.entries(data).filter(([key]) => keys.includes(key)));
  const options = Object.assign(Object.create(null) as JsonObject, entries);
  return { manifest, format, options };
}
