import { codes, QuasitError } from "@quasit/core";

import { name } from "./fields.js";
import { markers, type Formats } from "./tasks.js";

/** Bounds on every path, fixed because a load walks a path's directories one call deeper each. */
export const overlayPaths = { maxDirectories: 32, maxBytes: 1024 } as const;

/** A refusal of one entry of an overlay, which names its path. */
export function refuse(path: string, reason: string): never {
  throw new QuasitError(codes.invalid, "Overlay " + JSON.stringify(path) + ": " + reason);
}

/** Only a task's own files are addressable, so an overlay cannot reach configuration, a mount or saved cases. */
export function checkPath(path: string, files: readonly string[]) {
  if (Buffer.byteLength(path, "utf8") > overlayPaths.maxBytes)
    refuse(path, "A path may hold at most " + String(overlayPaths.maxBytes) + " bytes");
  if (path.includes("\0") || path.includes("\\")) refuse(path, "A path may not hold a NUL or a backslash");
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === ".."))
    refuse(path, "Expected a relative path with no empty, . or .. segment");
  const [root, ...directories] = parts;
  const file = directories.pop() ?? "";
  if (root !== "tasks" && root !== "workflows") refuse(path, "Expected a path under tasks/ or workflows/");
  if (!directories.length || !files.includes(file))
    refuse(path, "Expected " + files.join(", ") + " in a directory under " + root + "/");
  if (directories.length > overlayPaths.maxDirectories)
    refuse(path, "A path may hold at most " + String(overlayPaths.maxDirectories) + " directories below " + root + "/");
  for (const directory of directories) {
    if (directory === "cases") refuse(path, "A path may not lie in a cases/ directory");
    try {
      name(directory, path);
    } catch {
      refuse(path, "Invalid directory name " + JSON.stringify(directory));
    }
  }
}

/**
 * Whether an overlay may name `path`, by the rules `parseOverlay` applies to each path, its depth and length included:
 * for a caller that lists the files an overlay may replace.
 */
export function overlayPath(path: string, formats: Formats) {
  try {
    checkPath(path, markers(formats));
    return true;
  } catch {
    return false;
  }
}
