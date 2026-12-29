import { createHash } from "node:crypto";
import { join } from "node:path";

import { codes, QuasitError, type TaskFormat, type TaskManifest, type TaskRevision } from "@quasit/core";

import { parseManifest } from "../manifest/parse.js";
import { confine, keepOutsideMounts, type Mount } from "../workspace/mounts.js";

import { directories, type Directory, type Source, type Tree } from "./source.js";

export type Formats = Readonly<Record<string, TaskFormat>>;

/** The formats a load accepts, with the file names that make a directory a task. */
export interface LoadFormats {
  readonly formats: Formats;
  readonly markers: readonly string[];
}

/** Where a walk's tasks are named: under the mount's namespace, or without one outside every `mounted` namespace. */
export interface WalkScope {
  readonly mount?: Mount;
  readonly mounted?: readonly string[];
}

/** A file that defines a task, named as in the task's directory, with the text the load read. */
export interface TaskFile {
  readonly name: string;
  readonly text: string;
}

/** A loaded task, the label of its directory and the files it was loaded from, its manifest first. */
export interface LoadedTask {
  readonly task: TaskRevision;
  readonly directory: string;
  /** The directory's path under the root it was walked from, with `/` separators. */
  readonly path: string;
  readonly files: readonly TaskFile[];
}

/** A directory whose own task does not load, and why. */
export interface UnloadedDirectory {
  readonly path: string;
  readonly message: string;
}

function refuseTwoImplementations(formats: Formats, files: Set<string>) {
  const found = [...new Set(Object.values(formats).map(entry => entry.file))].filter(name => files.has(name));
  if (found.length > 1) {
    throw new Error("Found both " + found.join(" and "));
  }
}

function revisionOf(manifest: TaskManifest, artifact: unknown, metadata: string, text: string) {
  // No path goes into the hash, so the same files give the same revision from any source.
  return createHash("sha256")
    .update(JSON.stringify([manifest, artifact, metadata, text]))
    .digest("hex");
}

async function loadTask(
  formats: Formats,
  source: Source,
  { directory, name, files }: Directory,
  { mount, mounted = [] }: WalkScope,
): Promise<LoadedTask> {
  let file = "task.yaml";
  try {
    if (!files.has(file)) {
      throw new Error("Missing manifest");
    }
    const metadata = await source.read(directory, file);
    const { manifest, format, options } = parseManifest(metadata, mount ? mount.namespace + "/" + name : name, formats);
    if (mount) {
      confine(manifest, mount);
    } else {
      keepOutsideMounts(manifest, mounted);
    }
    const prepare = format.prepare(options);
    refuseTwoImplementations(formats, files);
    file = format.file;
    if (!files.has(file)) {
      throw new Error("Missing implementation for " + manifest.driver);
    }
    const text = await source.read(directory, file);
    const artifact = prepare(text);
    const revision = revisionOf(manifest, artifact, metadata, text);
    const read = [
      { name: "task.yaml", text: metadata },
      { name: file, text },
    ];
    return { task: { revision, manifest, artifact }, directory, path: name, files: read };
  } catch (error) {
    throw new QuasitError(codes.invalid, join(directory, file) + ": " + errorMessage(error));
  }
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** The file names that make a directory a task. */
export function markerFiles(formats: Formats) {
  return ["task.yaml", ...Object.values(formats).map(format => format.file)];
}

/**
 * Walk the tasks directory at the root of `tree` and load every task in it, named under the mount's namespace if any.
 * Without a mount, no task may be named inside one of the `mounted` namespaces. A directory whose task does not load
 * rejects, or is added to `unloaded` when that is given, while a failure of the walk itself always rejects.
 */
export async function collect(
  { formats, markers }: LoadFormats,
  tree: Tree,
  scope: WalkScope,
  unloaded?: UnloadedDirectory[],
) {
  const { source, root } = tree;
  const tasks: LoadedTask[] = [];
  for await (const entry of directories(source, root, markers)) {
    try {
      tasks.push(await loadTask(formats, source, entry, scope));
    } catch (error) {
      if (!unloaded) {
        throw error;
      }
      unloaded.push({ path: entry.name, message: errorMessage(error) });
    }
  }
  return tasks;
}
