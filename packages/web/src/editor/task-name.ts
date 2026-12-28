import type { Files } from "./overlay.js";

/**
 * The name of the task a file belongs to: its directory under `tasks/`, the one that holds `cases/` for a saved case,
 * or the `name` its manifest gives on a line of its own. This reads no YAML, so a name written another way is missed;
 * the panel lets it be typed.
 */
export function taskOf(path: string, files: Files): string | undefined {
  const [, name] = /^tasks\/(.+)\/cases\/[^/]+\.json$/.exec(path) ?? /^tasks\/(.+)\/[^/]+$/.exec(path) ?? [];
  if (name === undefined) {
    return undefined;
  }
  const directory = "tasks/" + name;
  const named = /^name:[ \t]*["']?([^"'\s#]+)["']?[ \t]*(#.*)?$/m.exec(files[directory + "/task.yaml"] ?? "");
  return named?.[1] ?? name;
}
