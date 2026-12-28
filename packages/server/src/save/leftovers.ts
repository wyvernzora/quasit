import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join, posix } from "node:path";

import type { Overlay } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";

/** The entries of `directory`, a path from `root`, or none when it does not exist. */
async function entries(root: string, directory: string): Promise<Dirent[]> {
  try {
    return await readdir(join(root, directory), { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Whether the save deletes every entry of the nonempty directory at `path`, which then goes as it empties. */
async function emptiedBy(root: string, path: string, deleted: ReadonlySet<string>) {
  const found = await entries(root, path);
  return found.length > 0 && found.every(entry => !entry.isDirectory() && deleted.has(path + "/" + entry.name));
}

/**
 * What a load would refuse in `directory` once `deleted` are gone, or undefined. A directory that still has its
 * manifest is a task, and one that loses everything is removed. Anything else must hold only directories that load in
 * turn: a file or a `cases` directory, even an empty one, would be left as a task without a manifest, unless the save
 * deletes every case file in it.
 */
async function leftBehind(root: string, directory: string, deleted: ReadonlySet<string>): Promise<string | undefined> {
  const found = await entries(root, directory);
  const kept = found.filter(entry => !deleted.has(directory + "/" + entry.name));
  if (kept.some(entry => entry.name === "task.yaml" && !entry.isDirectory())) {
    return undefined;
  }
  // A directory that was empty already is refused by the load itself, as a task without a manifest.
  if (!kept.length) {
    return undefined;
  }
  for (const entry of kept) {
    const path = directory + "/" + entry.name;
    if (entry.isDirectory() && entry.name === "cases" && (await emptiedBy(root, path, deleted))) {
      continue;
    }
    if (!entry.isDirectory() || entry.name === "cases") {
      return path;
    }
    const inner = await leftBehind(root, path, deleted);
    if (inner !== undefined) {
      return inner;
    }
  }
  return undefined;
}

/**
 * Refuse a save that would leave behind what a load refuses. Under an overlay, a task whose files are deleted goes with
 * everything else in its directory, its saved cases included, but a save deletes only the files the overlay names. So
 * a directory that loses its task files and gains none must be emptied, which removes it, or hold only the tasks below
 * it. `existing` are the deleted paths that exist.
 */
export async function refuseLeftovers(root: string, overlay: Overlay, existing: ReadonlySet<string>) {
  const deleted = new Set([...overlay].filter(([, text]) => text === null).map(([path]) => path));
  const written = new Set([...overlay].filter(([, text]) => text !== null).map(([path]) => posix.dirname(path)));
  // A deleted case leaves its task's directory as it was, so only a deleted task file can empty one.
  const emptied = new Set(
    [...existing].map(path => posix.dirname(path)).filter(directory => posix.basename(directory) !== "cases"),
  );
  for (const directory of [...emptied].filter(path => !written.has(path)).sort()) {
    const stray = await leftBehind(root, directory, deleted);
    if (stray !== undefined) {
      throw new QuasitError(codes.invalid, `Overlay: ${stray} would be left behind, and an overlay cannot delete it`);
    }
  }
}
