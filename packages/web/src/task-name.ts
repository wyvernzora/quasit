import type { Files } from "./overlay.js";

/**
 * The name of the task a file belongs to: its directory under `tasks/` or `workflows/`, or the `name` its manifest
 * gives on a line of its own. This reads no YAML, so a name written another way is missed; the panel lets it be typed.
 */
export function taskOf(path: string, files: Files): string | undefined {
  const [, root, name] = /^(tasks|workflows)\/(.+)\/[^/]+$/.exec(path) ?? [];
  if (root === undefined || name === undefined) return undefined;
  const directory = root + "/" + name;
  const named = /^name:[ \t]*["']?([^"'\s#]+)["']?[ \t]*(#.*)?$/m.exec(files[directory + "/task.yaml"] ?? "");
  return named?.[1] ?? name;
}
