import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { expect, it } from "vitest";

import { GitError, gitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { commit, feed, git, init, scratch } from "../../../../test/git-fixture.js";

/** The fixture's committer date, which every commit it makes carries. */
const committed = Date.parse("2026-01-01T00:00:00Z");

async function fixture() {
  const root = join(await scratch(), "repo");
  init(root);
  const write = async (path: string, text: string) => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  };
  return { root, write, open: () => gitRepository(root) };
}

it("answers a commit's subject line and its committer date, not its author date", async () => {
  const { root, write, open } = await fixture();
  await write("tasks/echo/task.yaml", "one");
  git(root, "add", "-A");
  git(root, "commit", "-q", "--date=2025-06-01T00:00:00Z", "-m", "Say one\n\nThe body says why.\n");
  const head = git(root, "rev-parse", "HEAD");
  expect(await (await open()).commits(head, 1)).toEqual([{ commit: head, message: "Say one", committedAt: committed }]);
  expect(git(root, "log", "-1", "--format=%at")).toBe(String(Date.parse("2025-06-01T00:00:00Z") / 1000));
});

it("lists the commits that changed a path, newest first, at most the count, leaving out another task's", async () => {
  const { root, write, open } = await fixture();
  await write("tasks/echo/task.yaml", "one");
  const first = commit(root, "First");
  await write("tasks/echoes/task.yaml", "other");
  commit(root, "Only the other task");
  await write("tasks/echo/task.ts", "two");
  const third = commit(root, "Third");
  await write("tasks/echo/task.ts", "three");
  const fourth = commit(root, "Fourth");
  const repository = await open();
  const listed = (count: number) => repository.commits(fourth, count, "tasks/echo");
  expect((await listed(10)).map(({ commit, message }) => [commit, message])).toEqual([
    [fourth, "Fourth"],
    [third, "Third"],
    [first, "First"],
  ]);
  expect((await listed(2)).map(({ commit }) => commit)).toEqual([fourth, third]);
  expect((await repository.commits(third, 10, "tasks/echo")).map(({ commit }) => commit)).toEqual([third, first]);
  expect(await repository.commits(fourth, 10)).toHaveLength(4);
});

it("lists a merge by what it changed relative to its first parent, and follows no rename", async () => {
  const { root, write, open } = await fixture();
  await write("tasks/old/task.yaml", "one");
  const created = commit(root, "Create");
  git(root, "mv", "tasks/old", "tasks/echo");
  const moved = commit(root, "Move");
  git(root, "checkout", "-q", "-b", "side");
  await write("tasks/echo/task.ts", "side");
  const side = commit(root, "Side");
  git(root, "checkout", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "-m", "Merge side", "side");
  const merge = git(root, "rev-parse", "HEAD");
  const repository = await open();
  expect((await repository.commits(merge, 10, "tasks/echo")).map(({ commit }) => commit)).toEqual([merge, moved]);
  expect((await repository.commits(side, 10, "tasks/echo")).map(({ commit }) => commit)).toEqual([side, moved]);
  expect((await repository.commits(merge, 10, "tasks/old")).map(({ commit }) => commit)).toEqual([moved, created]);
});

it("reads a path that starts with a dash or holds a glob as a literal path", async () => {
  const { root, write, open } = await fixture();
  await write("tasks/echo/task.yaml", "one");
  const first = commit(root, "First");
  await write("--all", "dash");
  const dashed = commit(root, "Dashed");
  await rename(join(root, "--all"), join(root, "tasks-moved"));
  const third = commit(root, "Third");
  const repository = await open();
  expect((await repository.commits(third, 10, "--all")).map(({ commit }) => commit)).toEqual([third, dashed]);
  expect(await repository.commits(third, 10, "tasks/*")).toEqual([]);
  expect((await repository.commits(third, 10, "tasks")).map(({ commit }) => commit)).toEqual([first]);
});

it("refuses a commit that is not a full object name before git reads it", async () => {
  const { root, write, open } = await fixture();
  await write("tasks/echo/task.yaml", "one");
  const head = commit(root);
  const repository = await open();
  for (const name of ["--all", "main", head.slice(0, 12)]) {
    await expect(repository.commits(name, 1)).rejects.toMatchObject({ code: codes.invalid });
  }
});

it("answers a commit with no readable committer date as dated 0, and the commits before it", async () => {
  const { root, write, open } = await fixture();
  await write("tasks/echo/task.yaml", "one");
  const first = commit(root, "First");
  const tree = git(root, "rev-parse", "HEAD^{tree}");
  const object = (parent: string, committer: string, subject: string) => {
    const text = `tree ${tree}\nparent ${parent}\nauthor t <t@x> 0 +0000\n${committer}\n\n${subject}\n`;
    return feed(root, text, "hash-object", "-t", "commit", "-w", "--literally", "--stdin");
  };
  const early = object(first, "committer t <t@x> -100 +0000", "Before 1970");
  const undated = object(early, "committer t <t@x>", "No date");
  const repository = await open();
  expect(await repository.commits(undated, 10)).toEqual([
    { commit: undated, message: "No date", committedAt: 0 },
    { commit: early, message: "Before 1970", committedAt: 0 },
    { commit: first, message: "First", committedAt: committed },
  ]);
});

it("rejects a listing it cannot read rather than leave a commit out", async () => {
  const { root, write, open } = await fixture();
  await write("tasks/echo/task.yaml", "one");
  const head = commit(root);
  const repository = await open();
  const bin = await scratch();
  await writeFile(join(bin, "git"), `#!/bin/sh\nprintf '${head} 1767225600 Fine\\nnot a line\\n'\n`);
  await chmod(join(bin, "git"), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = bin + ":" + (saved ?? "");
  try {
    await expect(repository.commits(head, 10)).rejects.toBeInstanceOf(GitError);
  } finally {
    process.env.PATH = saved;
  }
});
