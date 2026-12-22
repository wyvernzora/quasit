import { git } from "./git.js";

/**
 * Read many blobs of one commit with a single `cat-file --batch`. Every request line is
 * `<commit>:<path>`; a line starting with `:` would read the index, and a newline in a path
 * would split it into two requests, so such a path is refused before anything is written.
 * Git 2.39 drops a carriage return before the newline, which would read another path, so that
 * is refused too.
 */
export async function blobs(directory: string, commit: string, paths: readonly string[]) {
  if (!paths.length) return [];
  for (const path of paths) {
    const breaks = path.includes("\n") ? "a newline" : path.includes("\r") ? "a carriage return" : "";
    if (breaks)
      throw new Error(
        "Refusing a path with " + breaks + ": " + commit.slice(0, 12) + ":" + JSON.stringify(path).slice(1, -1),
      );
  }
  const input = paths.map(path => commit + ":" + path + "\n").join("");
  const { stdout } = await git(directory, ["cat-file", "--batch"], input);
  const result: Uint8Array[] = [];
  let at = 0;
  for (const path of paths) {
    const end = stdout.indexOf(10, at);
    const header = stdout.subarray(at, end < 0 ? stdout.length : end).toString("utf8");
    const [type, size] = header.split(" ").slice(-2);
    if (end < 0 || type !== "blob" || !/^\d+$/.test(size ?? ""))
      throw new Error("Expected a blob at " + commit.slice(0, 12) + ":" + path);
    const start = end + 1;
    at = start + Number(size) + 1;
    result.push(stdout.subarray(start, at - 1));
  }
  return result;
}
