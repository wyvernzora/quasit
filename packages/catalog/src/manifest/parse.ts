import type { JsonObject, TaskFormat } from "@quasit/core";

import { checkedSchema, knownFields, nonemptyText, taskName } from "./fields.js";
import { bindings, limits } from "./requests.js";
import { parseYaml } from "./yaml.js";

export function parseManifest(source: string, directory: string, formats: Readonly<Record<string, TaskFormat>>) {
  const value = parseYaml(source);
  const common = ["name", "description", "driver", "input", "output", "tools", "limits"];
  const names = Object.keys(formats);
  const data = knownFields(value, "manifest", [...common, ...names.flatMap(id => formats[id]?.keys ?? [])]);
  const driver = data.driver;
  const format = typeof driver === "string" && Object.hasOwn(formats, driver) ? formats[driver] : undefined;
  if (typeof driver !== "string" || !format) {
    throw new Error("Expected " + names.join(" or ") + " at /driver");
  }
  const keys = format.keys ?? [];
  knownFields(data, "manifest", [...common, ...keys]);
  const manifest = {
    name: taskName(data.name === undefined ? directory : data.name, "/name"),
    description: nonemptyText(data.description, "/description"),
    driver,
    input: checkedSchema(data.input, "/input"),
    output: checkedSchema(data.output, "/output"),
    ...(data.tools !== undefined && { tools: bindings(data.tools) }),
    ...(data.limits !== undefined && { limits: limits(data.limits) }),
  };
  // Only the manifest's own entries on a null prototype, so an unset key reads undefined and __proto__ stays data.
  const entries = Object.fromEntries(Object.entries(data).filter(([key]) => keys.includes(key)));
  const options = Object.assign(Object.create(null) as JsonObject, entries);
  return { manifest, format, options };
}
