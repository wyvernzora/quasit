import { codes, QuasitError } from "@quasit/core";

import { isCaseFile } from "../case/file.js";
import { taskName } from "../manifest/fields.js";
import { markerFiles, type Formats } from "../task/load.js";

/** Bounds on every path, fixed because a load walks a path's directories one call deeper each. */
export const overlayPaths = { maxDirectories: 32, maxBytes: 1024 } as const;

/** A refusal of one entry of an overlay, which names its path. */
export function refuse(path: string, reason: string): never {
  throw new QuasitError(codes.invalid, "Overlay " + JSON.stringify(path) + ": " + reason);
}

const caseRule =
  "A path in a cases/ directory must be tasks/<task directory>/cases/<name>.json, with a name of lowercase letters, " +
  "digits, - and _ that starts with a letter or a digit";

/** Whether a path's directories and file name a case file directly in the `cases/` of a directory below tasks/. */
const inCases = (directories: readonly string[], file: string) => {
  const position = directories.indexOf("cases");
  return position > 0 && position === directories.length - 1 && isCaseFile(file);
};

/** The segments of a path, refusing one too long, one that holds a NUL or a backslash, or one with an empty segment. */
function pathSegments(path: string) {
  if (Buffer.byteLength(path, "utf8") > overlayPaths.maxBytes) {
    refuse(path, "A path may hold at most " + String(overlayPaths.maxBytes) + " bytes");
  }
  if (path.includes("\0") || path.includes("\\")) {
    refuse(path, "A path may not hold a NUL or a backslash");
  }
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) {
    refuse(path, "Expected a relative path with no empty, . or .. segment");
  }
  return parts;
}

function checkDirectories(path: string, directories: readonly string[], root: string) {
  // A case's `cases/` is not walked, so its task directory is held to the limit of the task's own files.
  if (directories.length > overlayPaths.maxDirectories) {
    refuse(path, "A path may hold at most " + String(overlayPaths.maxDirectories) + " directories below " + root + "/");
  }
  for (const directory of directories) {
    try {
      taskName(directory, path);
    } catch {
      refuse(path, "Invalid directory name " + JSON.stringify(directory));
    }
  }
}

/**
 * Only a task's own files and its saved cases are addressable, so an overlay cannot reach configuration or a mount.
 * Resolves with whether the path is a case file, whose directory's walk skips `cases/`.
 */
export function checkPath(path: string, files: readonly string[]) {
  const [root, ...directories] = pathSegments(path);
  const file = directories.pop() ?? "";
  if (root !== "tasks") {
    refuse(path, "Expected a path under tasks/");
  }
  const isCase = inCases(directories, file);
  if (isCase) {
    directories.pop();
  } else if (directories.includes("cases")) {
    refuse(path, caseRule);
  } else if (!directories.length || !files.includes(file)) {
    refuse(path, "Expected " + files.join(", ") + " in a directory under " + root + "/");
  }
  checkDirectories(path, directories, root);
  return isCase;
}

/** The task directory of a path that `checkPath` accepted as a case file, or undefined for a task file's path. */
export function caseDirectory(path: string) {
  const parts = path.split("/");
  return parts.at(-2) === "cases" ? parts.slice(0, -2).join("/") : undefined;
}

/**
 * Whether an overlay may name `path`, by the rules `parseOverlay` applies to each path, its depth and length included:
 * for a caller that lists the files an overlay may replace.
 */
export function overlayPath(path: string, formats: Formats) {
  return overlayFile(path, markerFiles(formats));
}

/** `overlayPath` for a caller that names the task files itself, `task.yaml` and each format's file, not the formats. */
export function overlayFile(path: string, files: readonly string[]) {
  try {
    checkPath(path, files);
    return true;
  } catch {
    return false;
  }
}
