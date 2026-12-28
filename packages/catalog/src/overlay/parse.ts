import { createHash } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import { parseCase } from "../case/parse.js";
import { checkText } from "../task/source.js";
import { errorMessage, markerFiles, type Formats } from "../task/load.js";

import { checkPath, refuse } from "./path.js";

declare const parsed: unique symbol;

/**
 * Files that replace, add to or delete from a workspace's `tasks/` for one load, by path from the workspace root: a
 * text replaces or adds the file, `null` deletes it. Only `parseOverlay` makes one.
 */
export type Overlay = ReadonlyMap<string, string | null> & { readonly [parsed]: true };

export interface OverlayLimits {
  /** The most paths an overlay may hold. */
  readonly maxEntries: number;
  /** The most UTF-8 bytes its texts may hold together. */
  readonly maxBytes: number;
}

export const overlayLimits: OverlayLimits = { maxEntries: 512, maxBytes: 4 * 1024 * 1024 };

function checkValue(path: string, value: unknown) {
  if (value === null) {
    return null;
  }
  if (typeof value !== "string") {
    refuse(path, "Expected text or null");
  }
  if (!value.isWellFormed()) {
    refuse(path, "Expected well-formed Unicode text");
  }
  try {
    return checkText(value, path.slice(path.lastIndexOf("/") + 1));
  } catch (error) {
    refuse(path, errorMessage(error));
  }
}

/** A case file's text must hold a case, by the rule the client reads one with, so a case the server keeps replays. */
function checkCase(path: string, text: string) {
  const parsed = parseCase(text);
  if ("fault" in parsed) {
    refuse(path, "Not a case: " + parsed.fault);
  }
}

/** The entries of an overlay received as JSON, which must be one plain object of at most `maxEntries` members. */
function overlayEntries(value: unknown, maxEntries: number) {
  const prototype: unknown = typeof value === "object" && value !== null ? Object.getPrototypeOf(value) : undefined;
  if (prototype !== Object.prototype && prototype !== null) {
    throw new QuasitError(codes.invalid, "Overlay: Expected an object mapping each path to text or null");
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > maxEntries) {
    throw new QuasitError(codes.invalid, "Overlay: Expected at most " + String(maxEntries) + " paths");
  }
  return entries;
}

function refuseFilesOnTheWay(overlay: ReadonlyMap<string, string | null>) {
  // A file on the way to another path would make the load depend on which of the two it applies first.
  for (const path of [...overlay.keys()].sort()) {
    for (let slash = path.indexOf("/"); slash >= 0; slash = path.indexOf("/", slash + 1)) {
      if (overlay.has(path.slice(0, slash))) {
        refuse(path.slice(0, slash), "A directory of " + JSON.stringify(path) + " cannot also be a file");
      }
    }
  }
}

/**
 * Validate an overlay received as JSON: one plain object mapping each path to the file's text or to `null`. Every
 * entry is checked before anything is loaded, within `limits`; a refusal is a `QuasitError` naming the path.
 */
export function parseOverlay(value: unknown, formats: Formats, limits: Partial<OverlayLimits> = {}): Overlay {
  const { maxEntries, maxBytes } = { ...overlayLimits, ...limits };
  const entries = overlayEntries(value, maxEntries);
  const files = markerFiles(formats);
  let bytes = 0;
  const overlay = new Map<string, string | null>();
  for (const [path, text] of entries) {
    const isCase = checkPath(path, files);
    const checked = checkValue(path, text);
    bytes += checked === null ? 0 : Buffer.byteLength(checked, "utf8");
    if (bytes > maxBytes) {
      refuse(path, "The texts exceed " + String(maxBytes) + " bytes together");
    }
    if (isCase && checked !== null) {
      checkCase(path, checked);
    }
    overlay.set(path, checked);
  }
  refuseFilesOnTheWay(overlay);
  return overlay as unknown as Overlay;
}

/** A digest of an overlay's entries that ignores their order, for a caller that records which overlay a load used. */
export function overlayDigest(overlay: Overlay) {
  const entries = [...overlay].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}
