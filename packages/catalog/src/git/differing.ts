import { git } from "./command.js";

/**
 * The paths of `paths` whose file is not the same in the trees of the commits `from` and `to`, sorted: other content or
 * mode, present in only one, or a regular file in one and a tree, a link or a submodule entry in the other. One
 * `diff-tree` compares the two trees alone, with no history between them and no rename detection, and lists every file
 * that differs, NUL-terminated and unquoted. The paths are matched here, so none reaches git as a pathspec.
 */
export async function differing(directory: string, from: string, to: string, paths: readonly string[]) {
  const comparing = ["diff-tree", "-r", "-z", "--no-renames", "--ignore-submodules=none"];
  // `--` with no path after it makes git read both names as commits, never as files.
  const { stdout } = await git(directory, [...comparing, from + "^{commit}", to + "^{commit}", "--"]);
  // Each record is a header and then its path, as two NUL-terminated fields.
  const changed = new Set(
    stdout
      .toString("utf8")
      .split("\0")
      .filter((_, index) => index % 2 === 1),
  );
  return paths.filter(path => changed.has(path)).sort();
}
