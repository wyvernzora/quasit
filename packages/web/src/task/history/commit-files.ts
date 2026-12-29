import * as api from "@quasit/api";

import { type Files, via } from "../../api/client.js";

/**
 * A reader of commits' files that reads each commit at most once: what it read is kept by the commit's name until
 * `forget`, and a read that failed is forgotten, so asking again reads again.
 */
export function filesOnce(read: (commit: string) => Promise<Files>) {
  const kept = new Map<string, Promise<Files>>();
  const filesOf = (commit: string) => {
    let files = kept.get(commit);
    if (files === undefined) {
      files = read(commit);
      kept.set(commit, files);
      files.catch(() => kept.delete(commit));
    }
    return files;
  };
  const forget = () => {
    kept.clear();
  };
  return { filesOf, forget };
}

/** The task files of a commit, from `GET /files?commit=`, each commit read once until another commit is deployed. */
export const { filesOf: commitFiles, forget: forgetCommitFiles } = filesOnce(commit =>
  api.readWorkspaceFiles({ commit }, { via }).then(answer => answer.files),
);

/** Published's files, a commit's from what the page keeps of it; a working tree has no commit to keep them by. */
export const publishedFiles = (commit: string | undefined): Promise<Files> =>
  commit === undefined ? api.readWorkspaceFiles({}, { via }).then(answer => answer.files) : commitFiles(commit);
