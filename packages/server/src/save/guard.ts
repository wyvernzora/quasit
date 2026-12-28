import type { Stats } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { join, sep } from "node:path";

import { codes, QuasitError } from "@quasit/core";

function refuse(path: string, reason: string): never {
  throw new QuasitError(codes.invalid, "Overlay " + JSON.stringify(path) + ": " + reason);
}

/** The entry at `path`, or undefined when there is none. */
async function entry(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/** Refuse a step that is a symbolic link or on another file system than the root's. */
function refuseCrossing(path: string, part: string, found: Stats, device: number) {
  if (found.isSymbolicLink()) {
    refuse(path, "The path passes through a symbolic link at " + part);
  }
  if (found.dev !== device) {
    refuse(path, "The path passes through a mount at " + part);
  }
}

/**
 * Refuse a save to `path`, a path from the workspace's real root `root`, unless every existing step to it is a
 * directory of the root's own file system, the target is a regular file or absent, and the nearest existing parent
 * resolves inside the root: a symbolic link or a mount on the way could make a write land outside the workspace.
 * Resolves with whether the target exists.
 */
export async function guardTarget(root: string, device: number, path: string) {
  const parts = path.split("/");
  let parent = root;
  let exists = false;
  for (const [index, part] of parts.entries()) {
    const at = join(parent, part);
    const found = await entry(at);
    if (!found) {
      break;
    }
    refuseCrossing(path, part, found, device);
    exists = index === parts.length - 1;
    if (exists && !found.isFile()) {
      refuse(path, "Expected a regular file");
    }
    if (exists) {
      break;
    }
    if (!found.isDirectory()) {
      refuse(path, "Expected a directory at " + part);
    }
    parent = at;
  }
  const real = await realpath(parent);
  if (real !== root && !real.startsWith(root + sep)) {
    refuse(path, "The path leaves the workspace");
  }
  return exists;
}
