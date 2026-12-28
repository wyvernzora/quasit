import type { Json, TaskManifest } from "@quasit/core";

import { knownFields, nonemptyText, taskName } from "../manifest/fields.js";
import { parseYaml } from "../manifest/yaml.js";

/** A directory of tasks from elsewhere in the workspace, whose tasks are named under `namespace`. */
export interface Mount {
  namespace: string;
  /** Relative to the workspace root, with `/` separators. */
  path: string;
  /** Exact tool names, and `<prefix>/*` for every name under `<prefix>/`. */
  grants: readonly string[];
}

/** One segment of a name, as a directory under tasks/ must be. */
function namespaceSegment(value: string, path: string) {
  if (value.includes("/")) {
    throw new Error("Invalid name at " + path);
  }
  return taskName(value, path);
}

function grants(value: Json | undefined, path: string) {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error("Expected an array at " + path);
  }
  return value.map((item, index) => {
    const pointer = path + "/" + String(index);
    const grant = nonemptyText(item, pointer);
    taskName(grant.endsWith("/*") ? grant.slice(0, -2) : grant, pointer);
    return grant;
  });
}

const contains = (outer: string, inner: string) => inner === outer || inner.startsWith(outer + "/");

/**
 * Read `mounts.yaml`: a mapping from each namespace to its `path` and optional `grants`. A namespace may not be
 * the name of a directory at the top of tasks/, `taken`, or a mounted task could take a workspace task's name. No
 * path lies in tasks/ or in another mount's path, since a task read twice would also have a name outside its
 * namespace.
 */
export function parseMounts(source: string, taken: readonly string[]): Mount[] {
  const value = parseYaml(source);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected an object at /");
  }
  const paths = new Map<string, string>();
  return Object.entries(value).map(([namespace, entry]) => {
    const pointer = "/" + namespace;
    namespaceSegment(namespace, pointer);
    if (taken.includes(namespace)) {
      throw new Error("The namespace " + namespace + " is a directory of tasks/ at " + pointer);
    }
    const data = knownFields(entry, pointer, ["path", "grants"]);
    // Every component is checked as a name is, so none is empty, `.` or `..` and none reads as a pathspec.
    const path = taskName(data.path, pointer + "/path");
    if (contains("tasks", path)) {
      throw new Error("A mount's path may not lie in tasks/ at " + pointer + "/path");
    }
    const other = [...paths].find(([known]) => contains(known, path) || contains(path, known))?.[1];
    if (other !== undefined) {
      throw new Error("The paths of the mounts " + other + " and " + namespace + " overlap at " + pointer + "/path");
    }
    paths.set(path, namespace);
    return { namespace, path, grants: grants(data.grants, pointer + "/grants") };
  });
}

/**
 * Keep a workspace task out of every mounted namespace, because a mounted task binds anything inside its own namespace
 * without a grant.
 */
export function keepOutsideMounts(manifest: TaskManifest, namespaces: readonly string[]) {
  const namespace = namespaces.find(namespace => manifest.name.startsWith(namespace + "/"));
  if (namespace !== undefined) {
    throw new Error(`The name ${manifest.name} lies inside the namespace of the mount ${namespace}`);
  }
}

/**
 * Confine a mounted task to its namespace, decided at load so no snapshot holds one that reaches further: its name
 * stays inside the namespace and each tool it binds is in the namespace or granted.
 */
export function confine(manifest: TaskManifest, { namespace, grants }: Mount) {
  const inside = (name: string) => name.startsWith(namespace + "/");
  if (!inside(manifest.name)) {
    throw new Error("A mounted task's name must start with " + namespace + "/");
  }
  for (const { alias, target } of manifest.tools ?? []) {
    const granted = grants.some(grant =>
      grant.endsWith("/*") ? target.startsWith(grant.slice(0, -1)) : target === grant,
    );
    if (!inside(target) && !granted) {
      throw new Error(`The tool ${alias} binds ${target}, which is outside ${namespace}/ and the mount's grants`);
    }
  }
}
