import { git } from "./command.js";
import type { TreeEntry } from "./repository.js";

/** Every entry at and below `path` in a commit, trees included, and the trees on the way to `path`, from one `ls-tree`. */
export async function treeEntries(directory: string, commit: string, path: string): Promise<TreeEntry[]> {
  const { stdout } = await git(directory, ["ls-tree", "-r", "-t", "-z", commit, "--", path]);
  return stdout
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .map(record => {
      const tab = record.indexOf("\t");
      const [mode = "", , object = ""] = record.slice(0, tab).split(" ");
      return { mode, object, path: record.slice(tab + 1) };
    });
}
