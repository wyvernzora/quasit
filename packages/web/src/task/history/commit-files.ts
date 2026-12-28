import { get } from "../../api/client.js";
import type { Files } from "../../editor/overlay.js";

/**
 * A reader of commits' files that reads each commit at most once: what it read is kept by the commit's name for as
 * long as the page is loaded, and a read that failed is forgotten, so asking again reads again.
 */
export function filesOnce(read: (commit: string) => Promise<Files>) {
  const kept = new Map<string, Promise<Files>>();
  return (commit: string) => {
    let files = kept.get(commit);
    if (files === undefined) {
      files = read(commit);
      kept.set(commit, files);
      files.catch(() => kept.delete(commit));
    }
    return files;
  };
}

/** The task files of a commit, from `GET /files?commit=`, each commit read once per page load. */
export const commitFiles = filesOnce(commit =>
  get<{ files: Files }>("/files?" + new URLSearchParams({ commit }).toString()).then(answer => answer.files),
);
