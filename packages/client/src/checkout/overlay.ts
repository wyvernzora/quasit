import { lstat, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";

import * as api from "@quasit/api";

import { ClientError, isObject, serverSender } from "../server/request.js";

import { checkoutGit, fields, rawDiffEntries } from "./git.js";
import { overlayPath } from "./overlay-path.js";

/** The commit the server runs, or undefined when it reads a working tree. */
export async function serverCommit(server: string) {
  const answer: unknown = await api.readCommit({ via: serverSender(server, { timeoutMs: 30_000 }) });
  const commit = isObject(answer) ? answer.commit : null;
  if (commit === undefined || (typeof commit === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(commit))) {
    return commit;
  }
  throw new ClientError("The server's answer is not a commit");
}

/** The real path of `checkout` when it is the top of a git checkout, or undefined otherwise. */
export async function checkoutRoot(checkout: string) {
  const toplevel = await checkoutGit(checkout, ["rev-parse", "--show-toplevel"], [128]);
  const root = await realpath(checkout).catch(() => undefined);
  // Only git's final newline is taken off, since a path may end in a space.
  return root !== undefined && toplevel?.toString("utf8").replace(/\n$/, "") === root ? root : undefined;
}

/**
 * A regular file's text, or undefined for anything else, such as a symbolic link, which the server would refuse. The
 * bytes are decoded as the catalog decodes them, so a file that is not UTF-8 fails the command, naming it.
 */
async function regularFileText(path: string) {
  if (!(await lstat(path).catch(() => undefined))?.isFile()) {
    return undefined;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await readFile(path));
  } catch {
    throw new ClientError(`The checkout's file ${JSON.stringify(path)} could not be read as UTF-8 text`);
  }
}

/** Whether a path the overlay rule accepts is a saved case rather than a task file. */
const isCase = (path: string) => path.split("/").at(-2) === "cases";

/**
 * The files under `tasks/` of the checkout that differ from `commit`, committed or not, and the untracked files there
 * that are not ignored, each as the overlay rule accepts it, a task file or, with `cases`, a saved case: a text, or
 * `null` for a deleted file. A case left out is never read. A submodule that differs cannot be sent, and is a warning.
 */
export async function difference(checkout: string, commit: string, warn: (line: string) => void, cases: boolean) {
  const shortCommit = commit.slice(0, 12);
  const root = await checkoutRoot(checkout);
  if (root === undefined) {
    warn(`${checkout} is not the top of a git checkout, so the server runs its commit ${shortCommit} unchanged`);
    return {};
  }
  if ((await checkoutGit(root, ["cat-file", "-e", commit + "^{commit}"], [1, 128])) === undefined) {
    throw new ClientError(`The checkout does not hold the server's commit ${shortCommit}: fetch it, then try again`);
  }
  const sent = (path: string) => overlayPath(path) && (cases || !isCase(path));
  const overlay: api.Overlay = {};
  const diff = await checkoutGit(root, ["diff", "--raw", "-z", "--no-renames", "--no-abbrev", commit, "--"]);
  for (const { modes, path } of rawDiffEntries(diff)) {
    if (/(^|\s|:)160000\s/.test(modes)) {
      warn(`The submodule ${path} differs from the server's commit and cannot be sent`);
    } else if (sent(path)) {
      const changed = modes.endsWith(" D") ? null : await regularFileText(join(root, path));
      if (changed !== undefined) {
        overlay[path] = changed;
      }
    }
  }
  const untracked = await checkoutGit(root, ["ls-files", "-z", "--others", "--exclude-standard", "--", "tasks"]);
  for (const path of fields(untracked).filter(sent)) {
    const added = await regularFileText(join(root, path));
    if (added !== undefined) {
      overlay[path] = added;
    }
  }
  return overlay;
}

/**
 * The task files of a difference, without its saved cases, or undefined when it holds none. A load ignores cases, so a
 * run gains nothing from them, while a case the server refuses would refuse every run that carried it.
 */
export function taskFiles(overlay: api.Overlay) {
  const files = Object.entries(overlay).filter(([path]) => !isCase(path));
  return files.length > 0 ? Object.fromEntries(files) : undefined;
}

/**
 * The overlay that makes a server that runs a commit load the checkout's task files instead, or undefined when the
 * server reads a working tree, which is then what runs, or when the checkout's task files do not differ.
 */
export async function checkoutOverlay(server: string, checkout: string, warn: (line: string) => void) {
  const commit = await serverCommit(server);
  if (commit === undefined) {
    return undefined;
  }
  // A case is left out before it is read, so one that is no text cannot fail a command that does not send it.
  return taskFiles(await difference(checkout, commit, warn, false));
}
