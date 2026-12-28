import type { DraftFiles } from "./server-drafts.js";
import { shortName } from "./task-sets.js";

/**
 * A change not yet stored: the file's new text, or none when its path leaves the draft, as a text equal to Published's
 * or a revert takes it out. Each change is its own object, so that a write's answer tells it from one made since.
 */
export interface Unsent {
  readonly text: string | undefined;
}

/** A draft's files with the unsent changes laid over them by path. */
export function laid(overlay: DraftFiles, unsent: ReadonlyMap<string, Unsent>): DraftFiles {
  const files = new Map(overlay);
  for (const [path, { text }] of unsent)
    if (text === undefined) files.delete(path);
    else files.set(path, text);
  return files;
}

/** Whether two file sets hold the same paths with the same texts. */
export const sameFiles = (one: DraftFiles, other: DraftFiles) =>
  one.size === other.size && [...one].every(([path, text]) => other.get(path) === text);

/**
 * The file a task's Code tab shows: its `task.ts`, else its `task.md`, at its `path`, its text the draft's when the
 * draft holds it, else Published's; none when the draft deletes it and Published has no other. Also whether the draft
 * holds it, and Published's text of it, which a change equal to it takes out of the draft.
 */
export function shownFile(
  name: string,
  path: string,
  published: Readonly<Record<string, string>>,
  overlay: DraftFiles,
) {
  for (const file of ["task.ts", "task.md"]) {
    const at = path + "/" + file;
    const before = Object.hasOwn(published, at) ? published[at] : undefined;
    const text = overlay.has(at) ? overlay.get(at) : before;
    if (typeof text === "string")
      return {
        label: shortName(name) + "/" + file,
        name: file,
        path: at,
        text,
        holds: overlay.has(at),
        published: before,
      };
  }
  return undefined;
}
