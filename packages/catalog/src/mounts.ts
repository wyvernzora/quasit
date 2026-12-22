import type { Json } from "@quasit/core";

import { fields, name, text } from "./fields.js";
import { parseYaml } from "./yaml.js";

/** A directory of tasks from elsewhere in the workspace, whose tasks are named under `namespace`. */
export interface Mount {
  namespace: string;
  /** Relative to the workspace root, with `/` separators. */
  path: string;
  /** Exact tool names, and `<prefix>/*` for every name under `<prefix>/`. */
  grants: readonly string[];
}

/** One segment of a name, as a directory under tasks/ must be. */
function segment(value: string, path: string) {
  if (value.includes("/")) throw new Error("Invalid name at " + path);
  return name(value, path);
}

function grants(value: Json | undefined, path: string) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("Expected an array at " + path);
  return value.map((item, index) => {
    const at = path + "/" + String(index);
    const grant = text(item, at);
    name(grant.endsWith("/*") ? grant.slice(0, -2) : grant, at);
    return grant;
  });
}

const contains = (outer: string, inner: string) => inner === outer || inner.startsWith(outer + "/");

/**
 * Read `mounts.yaml`: a mapping from each namespace to its `path` and optional `grants`. A namespace may not be
 * the name of a directory at the top of tasks/, or a mounted task could take a workspace task's name. No path lies
 * in tasks/ or in another mount's path, since a task read twice would also have a name outside its namespace.
 */
export function parseMounts(source: string, taken: readonly string[]): Mount[] {
  const value = parseYaml(source);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object at /");
  const paths = new Map<string, string>();
  return Object.entries(value).map(([namespace, entry]) => {
    const at = "/" + namespace;
    segment(namespace, at);
    if (taken.includes(namespace)) throw new Error("The namespace " + namespace + " is a directory of tasks/ at " + at);
    const data = fields(entry, at, ["path", "grants"]);
    // Every component is checked as a name is, so none is empty, `.` or `..` and none reads as a pathspec.
    const path = name(data.path, at + "/path");
    if (contains("tasks", path)) throw new Error("A mount's path may not lie in tasks/ at " + at + "/path");
    const other = [...paths].find(([known]) => contains(known, path) || contains(path, known))?.[1];
    if (other !== undefined)
      throw new Error("The paths of the mounts " + other + " and " + namespace + " overlap at " + at + "/path");
    paths.set(path, namespace);
    return { namespace, path, grants: grants(data.grants, at + "/grants") };
  });
}
