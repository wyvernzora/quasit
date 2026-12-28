/** Task files by their paths from the workspace root, as `GET /files` answers them. */
export type Files = Readonly<Record<string, string>>;

/**
 * One change kept in the browser: the text it gives the file, `null` to delete it, and the server's text it was made
 * from, `null` when the file did not exist.
 */
export interface Entry {
  readonly text: string | null;
  readonly base: string | null;
}

/** The changes kept in the browser, by path. */
export type Overlay = Readonly<Record<string, Entry>>;

/** What a request carries: a text replaces or adds a file, `null` deletes it. */
export type Sent = Readonly<Record<string, string | null>>;

export type Change = "added" | "changed" | "deleted";

const without = (overlay: Overlay, path: string): Overlay =>
  Object.fromEntries(Object.entries(overlay).filter(([key]) => key !== path));
const byPath = <T>(entries: [string, T][]) => entries.sort(([a], [b]) => (a < b ? -1 : 1));
const current = (files: Files, path: string) => files[path] ?? null;

/** Whether the server's file is no longer the one the change was made from: changed on disk, or another workspace. */
export const conflicting = (files: Files, path: string, entry: Entry) => current(files, path) !== entry.base;

/** Keep only the entries that change what they were made from, so an edit back to that text is no change. */
function prune(overlay: Overlay): Overlay {
  return Object.fromEntries(Object.entries(overlay).filter(([, { text, base }]) => text !== base));
}

/** The files as the overlay changes them, sorted by path. */
export function overlaid(files: Files, overlay: Overlay): Files {
  const merged = { ...files, ...Object.fromEntries(Object.entries(overlay).map(([path, { text }]) => [path, text])) };
  return Object.fromEntries(
    byPath(Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== null)),
  );
}

/** Set a file's text. A new change is made from the server's text now; one already kept keeps what it was made from. */
export function edit(files: Files, overlay: Overlay, path: string, text: string | null): Overlay {
  const kept = overlay[path];
  const base = kept ? kept.base : current(files, path);
  return prune({ ...overlay, [path]: { text, base } });
}

/** Undo every change to one file. */
export function revert(overlay: Overlay, path: string): Overlay {
  return without(overlay, path);
}

/** Keep the change to a conflicting file, now made from the server's current text. */
export function keepMine(files: Files, overlay: Overlay, path: string): Overlay {
  const entry = overlay[path];
  return entry ? prune({ ...overlay, [path]: { text: entry.text, base: current(files, path) } }) : overlay;
}

/** Delete a file: the server's is deleted, and one only the overlay adds is dropped, as a deletion of nothing. */
export function remove(files: Files, overlay: Overlay, path: string): Overlay {
  return edit(files, overlay, path, null);
}

/** Add a file, which must not exist under the overlay yet. */
export function create(files: Files, overlay: Overlay, path: string, text: string): Overlay {
  if (path in overlaid(files, overlay)) {
    throw new Error("A file " + path + " exists already");
  }
  return edit(files, overlay, path, text);
}

/** How the overlay changes each path it holds, and whether it conflicts with the server's file, sorted by path. */
export function changes(files: Files, overlay: Overlay): [string, Change, boolean][] {
  const listed = Object.entries(overlay).map(([path, entry]): [string, [Change, boolean]] => [
    path,
    [entry.text === null ? "deleted" : entry.base === null ? "added" : "changed", conflicting(files, path, entry)],
  ]);
  return byPath(listed).map(([path, [change, conflict]]) => [path, change, conflict]);
}

/** What a request carries: every change that does not conflict, or nothing when there is none. */
export function sent(files: Files, overlay: Overlay): Sent | undefined {
  const kept = Object.entries(overlay).filter(([path, entry]) => !conflicting(files, path, entry));
  return kept.length ? Object.fromEntries(kept.map(([path, { text }]) => [path, text])) : undefined;
}

/**
 * The overlay once a save of `saved` has written and answered `files`. A change saved as it still is now is dropped;
 * one edited while the save was pending is kept, made from what the save wrote; one that was not sent stays as it was.
 */
export function afterSave(files: Files, overlay: Overlay, saved: Sent): Overlay {
  const kept = Object.entries(overlay).flatMap(([path, entry]): [string, Entry][] => {
    if (!(path in saved)) {
      return [[path, entry]];
    }
    return entry.text === saved[path] ? [] : [[path, { text: entry.text, base: current(files, path) }]];
  });
  return prune(Object.fromEntries(kept));
}
