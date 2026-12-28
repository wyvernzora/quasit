import { codes } from "@quasit/core";

import { git, GitError } from "./command.js";

/** A commit as a history lists it. */
export interface CommitSummary {
  /** Its full object name. */
  readonly commit: string;
  /** Its subject, as git's `%s` reads the message. */
  readonly message: string;
  /** Its committer date, in milliseconds since the Unix epoch, or `0` when git reads none, as for one before 1970. */
  readonly committedAt: number;
}

/**
 * One `%H %ct %s` line. `%s` joins the lines of the first paragraph, so a subject never holds a newline, but it may
 * hold a carriage return or a line separator, which `.` matches only with `s`. `%ct` is empty for a commit whose
 * committer date git cannot read, such as one before 1970 or none at all.
 */
const summaryLine = /^([0-9a-f]+) (\d*) (.*)$/s;

/**
 * The commits from `from` along first parents, newest first, at most `count`; with `path`, only those that changed a
 * file at or below it relative to their first parent, renames not followed. `rev-list` is plumbing, so no `log.*`
 * setting of the repository applies, and the message is re-encoded as UTF-8 whatever the repository's config asks.
 * The path comes after `--` and is read as a literal path, never as pathspec magic or a glob. A line that does not
 * read rejects rather than leave out a commit, which would hide every commit after it.
 */
export async function commits(directory: string, from: string, count: number, path?: string) {
  const format = ["--no-commit-header", "--encoding=UTF-8", "--format=%H %ct %s"];
  const listing = ["rev-list", "--first-parent", ...format, "--max-count=" + String(count), "--end-of-options", from];
  const paths = ["--", ...(path === undefined ? [] : [path])];
  const literal = { GIT_LITERAL_PATHSPECS: "1" };
  const { stdout } = await git(directory, [...listing, ...paths], { environment: literal });
  const found: CommitSummary[] = [];
  const text = stdout.toString("utf8");
  for (const listed of text === "" ? [] : text.replace(/\n$/, "").split("\n")) {
    const parsed = summaryLine.exec(listed);
    if (!parsed) {
      throw new GitError(codes.invalid, "git rev-list: Unexpected output");
    }
    found.push({ commit: String(parsed[1]), message: String(parsed[3]), committedAt: Number(parsed[2]) * 1000 });
  }
  return found;
}
