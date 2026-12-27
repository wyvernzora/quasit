/** What `GET /commit` answers: the deployed commit, or nothing when the server reads a working tree. */
export interface CommitAnswer {
  readonly commit?: string;
}

/**
 * The version in view, in words: the deployed commit as the word and the commit's first seven characters, or, when
 * the server reads a working tree and so runs no commit, that; and what the workflows run, which is the same.
 */
export function versionText({ commit }: CommitAnswer) {
  return commit === undefined
    ? { label: "Working tree", runs: "Workflows run the working tree." }
    : { label: "Published", commit: commit.slice(0, 7), runs: "Workflows run Published." };
}
