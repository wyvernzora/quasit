import type { ReadCommit200 } from "@quasit/api";

/**
 * The version the server runs, in words: the deployed commit as the word and the commit's first seven characters, or,
 * when the server reads a working tree and so runs no commit, that.
 */
export function versionText({ commit }: ReadCommit200) {
  return commit === undefined ? { label: "Working tree" } : { label: "Published", commit: commit.slice(0, 7) };
}
