import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { onTestFinished } from "vitest";

// Nothing from the machine's git configuration reaches a fixture, so every commit is reproducible.
const env = {
  PATH: process.env.PATH ?? "",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "Fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.invalid",
  GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z",
  GIT_COMMITTER_NAME: "Fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.invalid",
  GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
};

/** Run the `git` on `PATH` in `cwd` with `input`. A missing git fails the test rather than skipping it. */
export function feed(cwd: string, input: string, ...args: string[]) {
  return execFileSync("git", ["-c", "init.defaultBranch=main", "-c", "protocol.file.allow=always", ...args], {
    cwd,
    env,
    input,
    encoding: "utf8",
  }).trim();
}

export function git(cwd: string, ...args: string[]) {
  return feed(cwd, "", ...args);
}

export function init(directory: string, ...args: string[]) {
  execFileSync("git", ["-c", "init.defaultBranch=main", "init", "-q", ...args, directory], { env });
}

/** Stage everything in the working tree at `root` and commit it, returning the commit. */
export function commit(root: string, message = "Change tasks") {
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", message);
  return git(root, "rev-parse", "HEAD");
}

export async function scratch() {
  const root = await mkdtemp(join(tmpdir(), "quasit-git-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  return root;
}
