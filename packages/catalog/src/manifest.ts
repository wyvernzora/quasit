import { parseDocument } from "yaml";

import type { Json } from "@quasit/core";

import { fields, name, schema, text } from "./fields.js";
import { bindings, limits } from "./requests.js";

function json(value: unknown): value is Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value !== "object") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(json);
  return Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every(json);
}

export function parseManifest(source: string, directory: string) {
  const document = parseDocument(source, { stringKeys: true, schema: "core", resolveKnownTags: false });
  const problem = document.errors[0] ?? document.warnings[0];
  if (problem) throw problem;
  const value: unknown = document.toJS({ maxAliasCount: 0 });
  if (!json(value)) throw new Error("Expected JSON-compatible YAML with finite numbers");
  const common = ["name", "description", "runtime", "input", "output", "tools", "limits"];
  const data = fields(value, "manifest", [...common, "model", "reasoningEffort"]);
  const runtime = data.runtime;
  if (runtime !== "typescript" && runtime !== "inference")
    throw new Error("Expected typescript or inference at /runtime");
  if (runtime === "typescript") fields(data, "manifest", common);
  const manifest = {
    name: name(data.name === undefined ? directory : data.name, "/name"),
    description: text(data.description, "/description"),
    runtime,
    input: schema(data.input, "/input"),
    output: schema(data.output, "/output"),
    ...(data.tools !== undefined && { tools: bindings(data.tools) }),
    ...(data.limits !== undefined && { limits: limits(data.limits) }),
  };
  if (runtime === "typescript") return { manifest, file: "cell.ts" as const };
  const model = text(data.model, "/model");
  if (!/^[^/\s]+\/[^/\s]+(?:\/[^/\s]+)*$/.test(model)) throw new Error("Expected provider/model at /model");
  const reasoningEffort = data.reasoningEffort;
  const efforts = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
  if (reasoningEffort !== undefined && (typeof reasoningEffort !== "string" || !efforts.includes(reasoningEffort)))
    throw new Error("Expected one of " + efforts.join(", ") + " at /reasoningEffort");
  return { manifest, file: "cell.md" as const, options: { model, ...(reasoningEffort && { reasoningEffort }) } };
}
