import { lstat, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";

import { checkoutGit, fields } from "./checkout-git.js";
import { overlayPath } from "./overlay-path.js";
import { ClientError, isObject, requestServer } from "./server-request.js";

export type Overlay = Record<string, string | null>;

/** The commit the server runs, or undefined when it reads a working tree. */
export async function serverCommit(server: string) {
  const answer = await requestServer(server, "/commit", 30_000);
  const commit = isObject(answer) ? answer.commit : null;
  if (commit === undefined || (typeof commit === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)))
    return commit;
  throw new ClientError("The server's answer is not a commit");
}

/** The real path of `checkout` when it is the top of a git checkout, or undefined otherwise. */
export async function checkoutRoot(checkout: string) {
  const top = await checkoutGit(checkout, ["rev-parse", "--show-toplevel"], [128]);
  const root = await realpath(checkout).catch(() => undefined);
  // Only git's final newline is taken off, since a path may end in a space.
  return root !== undefined && top?.toString("utf8").replace(/\n$/, "") === root ? root : undefined;
}

/**
 * A regular file's text, or undefined for anything else, such as a symbolic link, which the server would refuse. The
 * bytes are decoded as the catalog decodes them, so a file that is not UTF-8 fails the command, naming it.
 */
async function text(path: string) {
  if (!(await lstat(path).catch(() => undefined))?.isFile()) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await readFile(path));
  } catch {
    throw new ClientError(`The checkout's file ${JSON.stringify(path)} could not be read as UTF-8 text`);
  }
}

/**
 * The files under `tasks/` of the checkout that differ from `commit`, committed or not, and the untracked files there
 * that are not ignored, each as the overlay rule accepts it: a text, or `null` for a deleted file. A submodule that
 * differs cannot be sent, and is a warning.
 */
export async function difference(checkout: string, commit: string, warn: (line: string) => void) {
  const short = commit.slice(0, 12);
  const root = await checkoutRoot(checkout);
  if (root === undefined) {
    warn(`${checkout} is not the top of a git checkout, so the server runs its commit ${short} unchanged`);
    return {};
  }
  if ((await checkoutGit(root, ["cat-file", "-e", commit + "^{commit}"], [1, 128])) === undefined)
    throw new ClientError(`The checkout does not hold the server's commit ${short}: fetch it, then try again`);
  const overlay: Overlay = {};
  const raw = fields(
    (await checkoutGit(root, ["diff", "--raw", "-z", "--no-renames", "--no-abbrev", commit, "--"])) ?? Buffer.of(),
  );
  for (let at = 0; at + 1 < raw.length; at += 2) {
    const [modes = "", path = ""] = [raw[at], raw[at + 1]];
    if (/(^|\s|:)160000\s/.test(modes))
      warn(`The submodule ${path} differs from the server's commit and cannot be sent`);
    else if (overlayPath(path)) {
      const changed = modes.endsWith(" D") ? null : await text(join(root, path));
      if (changed !== undefined) overlay[path] = changed;
    }
  }
  const untracked = await checkoutGit(root, ["ls-files", "-z", "--others", "--exclude-standard", "--", "tasks"]);
  for (const path of fields(untracked ?? Buffer.of()).filter(overlayPath)) {
    const added = await text(join(root, path));
    if (added !== undefined) overlay[path] = added;
  }
  return overlay;
}

/**
 * The overlay that makes a server that runs a commit load the checkout's task files instead, or undefined when the
 * server reads a working tree, which is then what runs, or when the checkout does not differ.
 */
export async function checkoutOverlay(server: string, checkout: string, warn: (line: string) => void) {
  const commit = await serverCommit(server);
  if (commit === undefined) return undefined;
  const overlay = await difference(checkout, commit, warn);
  return Object.keys(overlay).length > 0 ? overlay : undefined;
}
