/** What `GET /commit` answers: the deployed commit and when it was made, or nothing when the server reads a working tree. */
export interface CommitAnswer {
  readonly commit?: string;
  readonly committedAt?: number;
}

/**
 * The version the server runs, in words: the deployed commit as the word and the commit's first seven characters, or,
 * when the server reads a working tree and so runs no commit, that.
 */
export function versionText({ commit }: CommitAnswer) {
  return commit === undefined ? { label: "Working tree" } : { label: "Published", commit: commit.slice(0, 7) };
}
