import { createHash } from "node:crypto";
import { join } from "node:path";

import { codes, QuasitError, type TaskFormat, type TaskRevision } from "@quasit/core";

import { parseManifest } from "./manifest.js";
import { confine, outside, type Mount } from "./mounts.js";
import { directories, type Directory, type Source } from "./source.js";

export type Formats = Readonly<Record<string, TaskFormat>>;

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

async function load(
  formats: Formats,
  source: Source,
  { directory, name, files }: Directory,
  mount?: Mount,
  mounted: readonly string[] = [],
  workflows = false,
): Promise<LoadedTask> {
  let file = "task.yaml";
  try {
    if (!files.has(file)) throw new Error("Missing manifest");
    const metadata = await source.read(directory, file);
    const { manifest, format, options } = parseManifest(metadata, mount ? mount.namespace + "/" + name : name, formats);
    if (mount) confine(manifest, mount);
    else outside(manifest, mounted);
    // What runs on its own is found in one place, so a plain task cannot quietly start running on a schedule.
    if (!mount && !workflows && manifest.triggers?.length)
      throw new Error("A task under tasks/ cannot declare triggers; triggers belong under workflows/");
    const prepare = format.prepare(options);
    const found = [...new Set(Object.values(formats).map(entry => entry.file))].filter(name => files.has(name));
    if (found.length > 1) throw new Error("Found both " + found.join(" and "));
    file = format.file;
    if (!files.has(file)) throw new Error("Missing implementation for " + manifest.driver);
    const text = await source.read(directory, file);
    const artifact = prepare(text);
    // No path goes into the hash, so the same files give the same revision from any source.
    const revision = createHash("sha256")
      .update(JSON.stringify([manifest, artifact, metadata, text]))
      .digest("hex");
    const read = [
      { name: "task.yaml", text: metadata },
      { name: file, text },
    ];
    return { task: { revision, manifest, artifact }, directory, path: name, files: read };
  } catch (error) {
    throw new QuasitError(codes.invalid, join(directory, file) + ": " + message(error));
  }
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** The file names that make a directory a task. */
export function markers(formats: Formats) {
  return ["task.yaml", ...Object.values(formats).map(format => format.file)];
}

/**
 * Walk the tasks directory `root` of a source and load every task in it, named under the mount's namespace if any.
 * Without a mount, no task may be named inside one of the `mounted` namespaces, and only a walk of `workflows`
 * accepts triggers.
 */
export async function collect(
  formats: Formats,
  source: Source,
  root: string,
  names: readonly string[],
  mount?: Mount,
  mounted: readonly string[] = [],
  workflows = false,
) {
  const tasks: LoadedTask[] = [];
  for await (const entry of directories(source, root, names))
    tasks.push(await load(formats, source, entry, mount, mounted, workflows));
  return tasks;
}
