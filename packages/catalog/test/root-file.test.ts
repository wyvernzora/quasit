import { chmod, mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { gitRepository, rootFile } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { commit, git, init, scratch } from "../../../test/git-fixture.js";

/** A repository whose working tree `prepare` fills before its one commit. */
async function committed(prepare: (root: string) => Promise<unknown>) {
  const root = join(await scratch(), "repo");
  init(root);
  await writeFile(join(root, "README"), "Workspace\n");
  await prepare(root);
  const head = commit(root);
  return { repository: await gitRepository(root), head };
}

it("reads a regular file at the root, executable or not, as its exact text", async () => {
  const text = "﻿limits: { maxDepth: 2 }\n";
  const { repository, head } = await committed(async root => {
    await writeFile(join(root, "quasit.yaml"), text);
    await writeFile(join(root, "connections.yaml"), "");
    await chmod(join(root, "connections.yaml"), 0o755);
  });
  await expect(rootFile(repository, head, "quasit.yaml")).resolves.toBe(text);
  await expect(rootFile(repository, head, "connections.yaml")).resolves.toBe("");
});

it("answers undefined for a file the commit does not hold at its root", async () => {
  const { repository, head } = await committed(async root => {
    await mkdir(join(root, "nested"));
    await writeFile(join(root, "nested/quasit.yaml"), "limits: {}\n");
  });
  await expect(rootFile(repository, head, "quasit.yaml")).resolves.toBeUndefined();
});

it.each([
  ["a symbolic link", (root: string) => symlink("README", join(root, "quasit.yaml")), "Symlink not allowed: "],
  [
    "a directory",
    async (root: string) => {
      await mkdir(join(root, "quasit.yaml"));
      await writeFile(join(root, "quasit.yaml/inner"), "x\n");
    },
    "Expected a regular file: ",
  ],
  [
    "text that is not UTF-8",
    (root: string) => writeFile(join(root, "quasit.yaml"), Buffer.from([0x61, 0xff, 0x0a])),
    "Expected UTF-8 text: ",
  ],
])("refuses %s, naming the file at the commit", async (_, prepare, message) => {
  const { repository, head } = await committed(prepare);
  await expect(rootFile(repository, head, "quasit.yaml")).rejects.toMatchObject({
    code: codes.invalid,
    message: message + head.slice(0, 12) + ":quasit.yaml",
  });
});

it("refuses a submodule entry, naming the file at the commit", async () => {
  const root = join(await scratch(), "repo");
  init(root);
  await writeFile(join(root, "README"), "Workspace\n");
  const first = commit(root);
  git(root, "update-index", "--add", "--cacheinfo", "160000," + first + ",quasit.yaml");
  git(root, "commit", "-q", "-m", "Add a submodule entry");
  const head = git(root, "rev-parse", "HEAD");
  await expect(rootFile(await gitRepository(root), head, "quasit.yaml")).rejects.toMatchObject({
    code: codes.invalid,
    message: "Expected a regular file: " + head.slice(0, 12) + ":quasit.yaml",
  });
});
