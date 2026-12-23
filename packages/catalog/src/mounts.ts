import type { Json, TaskManifest } from "@quasit/core";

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

/** The directories at the top of tasks/ and of workflows/, by root. */
export type Taken = Readonly<Record<"tasks" | "workflows", readonly string[]>>;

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
 * the name of a directory at the top of tasks/ or workflows/, or a mounted task could take a workspace task's name. No
 * path lies in either root or in another mount's path, since a task read twice would also have a name outside its
 * namespace.
 */
export function parseMounts(source: string, taken: Taken): Mount[] {
  const value = parseYaml(source);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object at /");
  const paths = new Map<string, string>();
  return Object.entries(value).map(([namespace, entry]) => {
    const at = "/" + namespace;
    segment(namespace, at);
    const root = (["tasks", "workflows"] as const).find(root => taken[root].includes(namespace));
    if (root) throw new Error("The namespace " + namespace + " is a directory of " + root + "/ at " + at);
    const data = fields(entry, at, ["path", "grants"]);
    // Every component is checked as a name is, so none is empty, `.` or `..` and none reads as a pathspec.
    const path = name(data.path, at + "/path");
    const inside = ["tasks", "workflows"].find(root => contains(root, path));
    if (inside) throw new Error("A mount's path may not lie in " + inside + "/ at " + at + "/path");
    const other = [...paths].find(([known]) => contains(known, path) || contains(path, known))?.[1];
    if (other !== undefined)
      throw new Error("The paths of the mounts " + other + " and " + namespace + " overlap at " + at + "/path");
    paths.set(path, namespace);
    return { namespace, path, grants: grants(data.grants, at + "/grants") };
  });
}

/**
 * Keep a workspace task out of every mounted namespace, because a mounted task binds anything inside its own namespace
 * without a grant.
 */
export function outside(manifest: TaskManifest, namespaces: readonly string[]) {
  const namespace = namespaces.find(namespace => manifest.name.startsWith(namespace + "/"));
  if (namespace !== undefined)
    throw new Error(`The name ${manifest.name} lies inside the namespace of the mount ${namespace}`);
}

/**
 * Confine a mounted task to its namespace, decided at load so no snapshot holds one that reaches further: its name
 * stays inside the namespace, it declares no triggers, and each tool it binds is in the namespace or granted.
 */
export function confine(manifest: TaskManifest, { namespace, grants }: Mount) {
  const inside = (name: string) => name.startsWith(namespace + "/");
  if (!inside(manifest.name)) throw new Error("A mounted task's name must start with " + namespace + "/");
  if (manifest.triggers?.length) throw new Error("A mounted task cannot declare triggers");
  for (const { alias, target } of manifest.tools ?? []) {
    const granted = grants.some(grant =>
      grant.endsWith("/*") ? target.startsWith(grant.slice(0, -1)) : target === grant,
    );
    if (!inside(target) && !granted)
      throw new Error(`The tool ${alias} binds ${target}, which is outside ${namespace}/ and the mount's grants`);
  }
}
