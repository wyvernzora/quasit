import { codes } from "@quasit/core";

import { git, GitError } from "./command.js";

function refuseLineBreaks(commit: string, paths: readonly string[]) {
  for (const path of paths) {
    const breaks = path.includes("\n") ? "a newline" : path.includes("\r") ? "a carriage return" : "";
    if (breaks) {
      throw new Error(
        "Refusing a path with " + breaks + ": " + commit.slice(0, 12) + ":" + JSON.stringify(path).slice(1, -1),
      );
    }
  }
}

/** The bytes of the blob whose header starts at `offset` of a `cat-file --batch` answer, and the offset after it. */
function nextBlob(stdout: Buffer, offset: number, location: string) {
  const end = stdout.indexOf(10, offset);
  const header = stdout.subarray(offset, end < 0 ? stdout.length : end).toString("utf8");
  const [type, size] = header.split(" ").slice(-2);
  if (header.endsWith(" missing")) {
    throw new GitError(codes.invalid, "git cat-file: No object at " + location);
  }
  if (end < 0 || type !== "blob" || !/^\d+$/.test(size ?? "")) {
    throw new Error("Expected a blob at " + location);
  }
  const start = end + 1;
  const next = start + Number(size) + 1;
  return { bytes: stdout.subarray(start, next - 1), next };
}

/**
 * Read many blobs of one commit with a single `cat-file --batch`. Every request line is
 * `<commit>:<path>`; a line starting with `:` would read the index, and a newline in a path
 * would split it into two requests, so such a path is refused before anything is written.
 * Git 2.39 drops a carriage return before the newline, which would read another path, so that
 * is refused too. Git answers an object the store does not hold as `missing` and still exits 0;
 * that is a repository git cannot read, not content at fault, so it rejects as a `GitError`.
 */
export async function blobs(directory: string, commit: string, paths: readonly string[]) {
  if (!paths.length) {
    return [];
  }
  refuseLineBreaks(commit, paths);
  const input = paths.map(path => commit + ":" + path + "\n").join("");
  const { stdout } = await git(directory, ["cat-file", "--batch"], { input });
  const result: Uint8Array[] = [];
  let offset = 0;
  for (const path of paths) {
    const blob = nextBlob(stdout, offset, commit.slice(0, 12) + ":" + path);
    offset = blob.next;
    result.push(blob.bytes);
  }
  return result;
}
