import { lstat } from "node:fs/promises";
import { join } from "node:path";

import { checkoutGit, fields, rawDiffEntries } from "../checkout/git.js";
import { overlayPath } from "../checkout/overlay-path.js";
import { ClientError } from "../server/request.js";

/** The most paths the refusal names, so the line stays readable however much differs. */
const mostPathsNamed = 10;

const isRegularFile = async (path: string) => (await lstat(path).catch(() => undefined))?.isFile() === true;

/** Whether a tracked file's mode differs, since a draft holds only text. */
function modeChanged(modes: string) {
  const [before = "", after = ""] = modes.slice(1).split(" ");
  return before !== "000000" && !modes.endsWith(" D") && before !== after;
}

/**
 * The paths under `tasks/` of the checkout at `root` that differ from `commit` in a way a draft cannot carry, sorted: a
 * path the overlay rule does not accept, such as a README, a path that is no regular file in the checkout, such as
 * a symbolic link, and a tracked file whose mode differs, since a draft holds only text. An untracked file that is
 * executable is not found: its text is sent, and the commit writes it as an ordinary file.
 */
async function unsentPaths(root: string, commit: string) {
  const found = new Set<string>();
  const diff = ["diff", "--raw", "-z", "--no-renames", "--no-abbrev", commit, "--", "tasks"];
  for (const { modes, path } of rawDiffEntries(await checkoutGit(root, diff))) {
    const deleted = modes.endsWith(" D");
    if (!overlayPath(path) || (!deleted && !(await isRegularFile(join(root, path)))) || modeChanged(modes)) {
      found.add(path);
    }
  }
  const untracked = await checkoutGit(root, ["ls-files", "-z", "--others", "--exclude-standard", "--", "tasks"]);
  for (const path of fields(untracked)) {
    if (!overlayPath(path) || !(await isRegularFile(join(root, path)))) {
      found.add(path);
    }
  }
  return [...found].sort();
}

/**
 * Refuse a publish of a checkout at `root` whose difference from `commit` holds a change the draft cannot carry, which
 * would otherwise be dropped or sent as something else, so that the commit published is not the checkout.
 */
export async function refuseUnsent(root: string, commit: string) {
  const paths = await unsentPaths(root, commit);
  if (!paths.length) {
    return;
  }
  const more = paths.length > mostPathsNamed ? `, and ${String(paths.length - mostPathsNamed)} more` : "";
  throw new ClientError(
    `A draft cannot carry these changes under tasks/: ${paths
      .slice(0, mostPathsNamed)
      .map(path => JSON.stringify(path))
      .join(", ")}${more}. Such changes reach the server only as a commit in its repository that a pull deploys`,
  );
}
