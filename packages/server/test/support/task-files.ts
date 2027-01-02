import { createHash } from "node:crypto";

import { parse } from "yaml";

import { inMemoryCatalog, type JsonObject, type TaskCatalog, type TaskManifest } from "@quasit/core";

import { taskFormats } from "../../src/server/drivers.js";

/** The texts of tasks by their paths: `tasks/<name>/task.yaml`, with `task.ts` or `task.md` beside it. */
export type TaskFiles = Readonly<Record<string, string>>;

/** A manifest of a TypeScript task, with `tools` as YAML lines under `tools:`. */
export function manifest(input: string, output: string, tools = "") {
  return `description: A task\ndriver: typescript\ninput: ${input}\noutput: ${output}\n${tools ? "tools:\n" + tools : ""}`;
}

/** An inference task whose `model` selects what the fake driver does. */
export function inference(model: string, extra = "") {
  return `description: Fake inference\ndriver: inference\nmodel: ${model}\ninput: { type: object }\noutput: { type: object }\n${extra}`;
}

/** A `tools` entry binding `alias` to `target`, with further YAML lines at its indentation. */
export const binding = (alias: string, target: string, ...lines: string[]) =>
  `  - alias: ${alias}\n    target: ${target}\n` + lines.map(line => "    " + line + "\n").join("");

function taskOf(name: string, files: TaskFiles) {
  const metadata = files[`tasks/${name}/task.yaml`] ?? "";
  const data = parse(metadata) as Omit<TaskManifest, "name"> & JsonObject;
  const { description, driver, input, output, tools, limits, ...options } = data;
  const format = taskFormats[driver];
  if (!format) {
    throw new Error("No format of " + driver);
  }
  const text = files[`tasks/${name}/${format.file}`] ?? "";
  const common = { name, description, driver, input, output };
  const given = { ...common, ...(tools && { tools }), ...(limits && { limits }) };
  const artifact = format.prepare(options)(text);
  const revision = createHash("sha256")
    .update(JSON.stringify([given, artifact, metadata, text]))
    .digest("hex");
  return { revision, manifest: given, artifact };
}

/** The catalog of the tasks that the files make. */
export function catalogOf(files: TaskFiles): TaskCatalog {
  const names = Object.keys(files).flatMap(path => /^tasks\/(.+)\/task\.yaml$/.exec(path)?.[1] ?? []);
  return inMemoryCatalog(names.map(name => taskOf(name, files)));
}
