import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { parse } from "yaml";

import { ClientError, isObject } from "../server/request.js";

/** How the catalog reads a manifest: text keys, the core schema, no custom tags and no aliases. */
const manifestOptions = { stringKeys: true, schema: "core", resolveKnownTags: false, maxAliasCount: 0 } as const;

/**
 * Check that the text of the manifest in `directory`, when there is one, names the task `task`, by giving no `name` or
 * that one. A case of a directory whose manifest names another task would run that other task's code. The manifest is
 * read as the catalog reads it, so the two agree on its name. A manifest that is not YAML is left to the server, whose
 * refusal names the line at fault.
 */
export function checkManifestName(text: string | undefined, directory: string, task: string) {
  let manifest: unknown;
  try {
    manifest = text === undefined ? undefined : (parse(text, manifestOptions) as unknown);
  } catch {
    manifest = undefined;
  }
  const name = isObject(manifest) ? manifest.name : undefined;
  if (name !== undefined && name !== task) {
    throw new ClientError(`The task.yaml in ${directory} names another task than ${JSON.stringify(task)}`);
  }
}

/** `checkManifestName` of the `task.yaml` in `directory`. */
export async function checkTaskName(directory: string, task: string) {
  checkManifestName(await readFile(join(directory, "task.yaml"), "utf8").catch(() => undefined), directory, task);
}
