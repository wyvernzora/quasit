import { createHash } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import { name } from "./fields.js";
import { checkText } from "./source.js";
import { markers, message, type Formats } from "./tasks.js";

declare const parsed: unique symbol;

/**
 * Files that replace, add to or delete from a workspace's `tasks/` and `workflows/` for one load, by path from the
 * workspace root: a text replaces or adds the file, `null` deletes it. Only `parseOverlay` makes one.
 */
export type Overlay = ReadonlyMap<string, string | null> & { readonly [parsed]: true };

export interface OverlayLimits {
  /** The most paths an overlay may hold. */
  readonly maxEntries: number;
  /** The most UTF-8 bytes its texts may hold together. */
  readonly maxBytes: number;
}

export const overlayLimits: OverlayLimits = { maxEntries: 512, maxBytes: 4 * 1024 * 1024 };

/** Bounds on every path, fixed because a load walks a path's directories one call deeper each. */
export const overlayPaths = { maxDirectories: 32, maxBytes: 1024 } as const;

function refuse(path: string, reason: string): never {
  throw new QuasitError(codes.invalid, "Overlay " + JSON.stringify(path) + ": " + reason);
}

/** Only a task's own files are addressable, so an overlay cannot reach configuration, a mount or saved cases. */
function checkPath(path: string, files: readonly string[]) {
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

function checkValue(path: string, value: unknown) {
  if (value === null) return null;
  if (typeof value !== "string") refuse(path, "Expected text or null");
  if (!value.isWellFormed()) refuse(path, "Expected well-formed Unicode text");
  try {
    return checkText(value, path.slice(path.lastIndexOf("/") + 1));
  } catch (error) {
    refuse(path, message(error));
  }
}

/**
 * Validate an overlay received as JSON: one plain object mapping each path to the file's text or to `null`. Every
 * entry is checked before anything is loaded, within `limits`; a refusal is a `QuasitError` naming the path.
 */
export function parseOverlay(value: unknown, formats: Formats, limits: Partial<OverlayLimits> = {}): Overlay {
  const { maxEntries, maxBytes } = { ...overlayLimits, ...limits };
  const prototype: unknown = typeof value === "object" && value !== null ? Object.getPrototypeOf(value) : undefined;
  if (prototype !== Object.prototype && prototype !== null)
    throw new QuasitError(codes.invalid, "Overlay: Expected an object mapping each path to text or null");
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > maxEntries)
    throw new QuasitError(codes.invalid, "Overlay: Expected at most " + String(maxEntries) + " paths");
  const files = markers(formats);
  let bytes = 0;
  const overlay = new Map<string, string | null>();
  for (const [path, text] of entries) {
    checkPath(path, files);
    const checked = checkValue(path, text);
    bytes += checked === null ? 0 : Buffer.byteLength(checked, "utf8");
    if (bytes > maxBytes) refuse(path, "The texts exceed " + String(maxBytes) + " bytes together");
    overlay.set(path, checked);
  }
  // A file on the way to another path would make the load depend on which of the two it applies first.
  for (const path of [...overlay.keys()].sort())
    for (let at = path.indexOf("/"); at >= 0; at = path.indexOf("/", at + 1))
      if (overlay.has(path.slice(0, at)))
        refuse(path.slice(0, at), "A directory of " + JSON.stringify(path) + " cannot also be a file");
  return overlay as unknown as Overlay;
}

/** A digest of an overlay's entries that ignores their order, for a caller that records which overlay a load used. */
export function overlayDigest(overlay: Overlay) {
  const entries = [...overlay].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}
