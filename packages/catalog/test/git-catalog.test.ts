import { execFileSync } from "node:child_process";
import { chmod, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { filesystemCatalog, gitCatalog, gitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { commit, git, init, scratch } from "./git-fixture.js";
import { code, formats, metadata, note, workspace } from "./workspace.js";

type Files = Record<string, string | Uint8Array>;

/** A working tree holding `files` under tasks/, committed to a fresh repository. */
async function committed(files: Files) {
  const { root, put } = await workspace();
  init(root);
  for (const [path, contents] of Object.entries(files)) await put(path, contents);
  await writeFile(join(root, "README.md"), "fixture");
  const head = commit(root);
  return { root, put, head, repository: await gitRepository(root) };
}

/** Both sources' results for the same files, with each source's own path prefix taken out. */
async function both(files: Files) {
  const { root, head, repository } = await committed(files);
  const real = await realpath(root);
  const settle = async (load: () => Promise<unknown>, prefixes: string[]) => {
    try {
      return { tasks: await load() };
    } catch (error) {
      expect(error).toMatchObject({ code: codes.invalid });
      return { error: prefixes.reduce((text, prefix) => text.replaceAll(prefix, ""), String(error)) };
    }
  };
  const disk = await settle(() => filesystemCatalog(formats, root).snapshot(), [real + "/", root + "/"]);
  const commit = await settle(
    async () => (await gitCatalog(formats, repository, head)).snapshot(),
    [head.slice(0, 12) + ":"],
  );
  return { disk, commit, head };
}

const task = { "task.yaml": metadata, "task.txt": code };
const at = (directory: string, files: Files) =>
  Object.fromEntries(Object.entries(files).map(([file, contents]) => [directory + "/" + file, contents]));

describe("the same files from a working tree and from a commit", () => {
  it.each([
    ["one task", at("support/route", task)],
    ["a namespace with its own task", { ...at("a", task), ...at("a/b", { "task.yaml": note, "task.note": "Read" }) }],
    ["a renamed task", at("x", { ...task, "task.yaml": metadata + "name: elsewhere/x\n" })],
    ["a byte order mark", at("x", { ...task, "task.txt": "﻿" + code })],
    [
      "a task beside unrelated files",
      { ...at("x", task), "x/notes.md": "hi", "y/z/task.md": "hi", ...at("y/z/w", task) },
    ],
  ])("load alike: %s", async (_, files) => {
    const { disk, commit, head } = await both(files);
    expect(commit).toEqual({ tasks: { ...(disk.tasks as object), commit: head } });
    expect(disk).toHaveProperty("tasks.tasks");
  });

  it.each([
    ["a missing manifest", at("x", { "task.txt": code })],
    ["a missing implementation", at("x", { "task.yaml": metadata })],
    ["files of two formats", at("x", { ...task, "task.note": "Read" })],
    ["empty text", at("x", { ...task, "task.txt": "  \n" })],
    ["invalid UTF-8", at("x", { ...task, "task.txt": new Uint8Array([255]) })],
    ["a NUL byte", at("x", { ...task, "task.txt": "a\0b" })],
    ["invalid YAML", at("x", { ...task, "task.yaml": "driver: [" })],
    ["a bad directory name", at("bad name", task)],
    ["task files directly under tasks/", task],
    ["a marker that is a directory", { ...at("x", { "task.txt": code }), "x/task.yaml/inner": "x" }],
    ["a duplicate name", { ...at("a", task), ...at("b", { ...task, "task.yaml": metadata + "name: a\n" }) }],
    ["a directory with no task", { "x/readme.md": "hi" }],
  ])("fail alike: %s", async (_, files) => {
    const { disk, commit } = await both(files);
    expect(disk).toHaveProperty("error");
    expect(commit).toEqual(disk);
  });
});

it("names the commit it read and resolves a ref to it", async () => {
  const { head, repository } = await committed(at("x", task));
  const snapshot = await (await gitCatalog(formats, repository, "main")).snapshot();
  expect(snapshot.commit).toBe(head);
  expect([...snapshot.tasks.keys()]).toEqual(["x"]);
});

it("loads from a SHA-256 repository and names its 64-character commit", async () => {
  const { root, put } = await workspace();
  init(root, "--object-format=sha256");
  await put("x/task.yaml", metadata);
  await put("x/task.txt", code);
  const head = commit(root);
  expect(head).toMatch(/^[0-9a-f]{64}$/);
  const snapshot = await (await gitCatalog(formats, await gitRepository(root), "main")).snapshot();
  expect(snapshot.commit).toBe(head);
  expect([...snapshot.tasks.keys()]).toEqual(["x"]);
});

it("never reads the working tree, and a bare clone and a packed repository read alike", async () => {
  const { root, put, head, repository } = await committed({ ...at("a", task), ...at("b", task) });
  const expected = await (await gitCatalog(formats, repository, head)).snapshot();
  await put("a/task.txt", "export default () => ({ edited: true })");
  await rm(join(root, "tasks/b"), { recursive: true });
  await put("c/task.yaml", metadata);
  await put("c/task.txt", code);
  expect(await (await gitCatalog(formats, repository, head)).snapshot()).toEqual(expected);
  const bare = join(await scratch(), "bare.git");
  git(root, "clone", "-q", "--bare", root, bare);
  expect(await (await gitCatalog(formats, await gitRepository(bare), head)).snapshot()).toEqual(expected);
  git(root, "gc", "-q", "--prune=now");
  expect(git(root, "count-objects", "-v")).toMatch(/^count: 0$/m);
  expect(await (await gitCatalog(formats, repository, head)).snapshot()).toEqual(expected);
});

it("reads an older commit after newer ones change and delete its files", async () => {
  const { root, put, head, repository } = await committed({ ...at("a", task), ...at("b", task) });
  const expected = await (await gitCatalog(formats, repository, head)).snapshot();
  await put("a/task.txt", "export default () => ({ edited: true })");
  commit(root);
  await rm(join(root, "tasks/b"), { recursive: true });
  commit(root);
  expect((await (await gitCatalog(formats, repository, "main")).snapshot()).tasks.has("b")).toBe(false);
  expect(await (await gitCatalog(formats, repository, head)).snapshot()).toEqual(expected);
});

it("reads an executable marker as a regular file", async () => {
  const { root, put, repository } = await committed({});
  await put("x/task.yaml", metadata);
  await put("x/task.txt", code);
  await chmod(join(root, "tasks/x/task.txt"), 0o755);
  const head = commit(root);
  expect(git(root, "ls-tree", head, "--", "tasks/x/task.txt")).toMatch(/^100755 /);
  expect((await (await gitCatalog(formats, repository, head)).snapshot()).tasks.has("x")).toBe(true);
});

it("never fetches a task file that a partial clone lacks from its remote", async () => {
  const { root } = await committed(at("x", task));
  git(root, "config", "uploadpack.allowFilter", "true");
  const base = await scratch();
  const fetched = join(base, "fetched");
  const program = join(base, "upload-pack");
  await writeFile(program, `#!/bin/sh\ntouch "${fetched}"\nexec git-upload-pack "$@"\n`);
  await chmod(program, 0o755);
  const partial = (name: string) => {
    const clone = join(base, name);
    git(base, "clone", "-q", "--no-checkout", "--filter=blob:none", "file://" + root, clone);
    git(clone, "config", "remote.origin.uploadpack", program);
    git(clone, "config", "protocol.file.allow", "always");
    return clone;
  };
  // Arm the fixture on a copy: plain git fetches the missing blob through the program.
  git(partial("armed"), "cat-file", "-p", "HEAD:tasks/x/task.yaml");
  await rm(fetched);
  const clone = partial("clone");
  // The refusal's wording is git's own and differs between versions, so only its code is asserted.
  await expect(gitCatalog(formats, await gitRepository(clone), "main")).rejects.toMatchObject({ code: codes.invalid });
  expect(execFileSync("ls", [base], { encoding: "utf8" }).split("\n")).not.toContain("fetched");
});

describe("refuses", () => {
  /** Load the commit that the working tree at `root` holds now, expecting `problem` after its label. */
  async function refused(root: string, problem: string, head = commit(root)) {
    const label = head.slice(0, 12) + ":tasks";
    await expect(gitCatalog(formats, await gitRepository(root), head)).rejects.toMatchObject({
      code: codes.invalid,
      message: problem.replaceAll("@", label),
    });
  }

  it("a symbolic link, as a working tree does", async () => {
    const { root, put } = await committed({});
    await put("x/task.yaml", metadata);
    await symlink("task.yaml", join(root, "tasks/x/task.txt"));
    await refused(root, "@: Symlink not allowed: @/x/task.txt");
  });

  it("a symbolic link at tasks/ itself", async () => {
    const { root } = await committed({});
    await mkdir(join(root, "elsewhere"));
    await writeFile(join(root, "elsewhere/x"), "x");
    await rm(join(root, "tasks"), { recursive: true, force: true });
    await symlink("elsewhere", join(root, "tasks"));
    await refused(root, "@: Symlink not allowed: @");
  });

  it("a submodule entry, saying so", async () => {
    const { root, head } = await committed(at("x", task));
    git(root, "update-index", "--add", "--cacheinfo", "160000," + head + ",tasks/x/vendor");
    git(root, "commit", "-q", "-m", "Add a submodule");
    await refused(root, "@: Submodule not allowed under tasks/: @/x/vendor", git(root, "rev-parse", "HEAD"));
  });

  it.each([
    ["non-UTF-8 text", new Uint8Array([255]), "The encoded data was not valid for encoding utf-8"],
    ["an empty file", "", "Expected nonempty text in task.txt"],
    ["a NUL byte", "a\0b", "Expected nonempty text in task.txt"],
  ])("%s, naming the file", async (_, contents, problem) => {
    const { root, put } = await committed(at("x", task));
    await put("x/task.txt", contents);
    await refused(root, "@/x/task.txt: " + problem);
  });

  it("a marker that is a directory", async () => {
    const { root, put } = await committed({});
    await put("x/task.txt", code);
    await put("x/task.yaml/inner", "x");
    await refused(root, "@: Expected a regular file: @/x/task.yaml");
  });

  it("a bad directory name", async () => {
    const { root, put } = await committed({});
    await put("bad name/task.yaml", metadata);
    await put("bad name/task.txt", code);
    await refused(root, "@: Invalid name at @/bad name");
  });

  it("a commit with no tasks/", async () => {
    const { root } = await committed({});
    await rm(join(root, "tasks"), { recursive: true, force: true });
    await refused(root, "@: No such directory: @");
  });

  it("a path with a newline", async () => {
    const { root, put } = await committed({});
    await put("a\nb/task.yaml", metadata);
    await put("a\nb/task.txt", code);
    const head = commit(root);
    await expect(gitCatalog(formats, await gitRepository(root), head)).rejects.toThrow(
      head.slice(0, 12) + ":tasks: Refusing a path with a newline: " + head.slice(0, 12) + ":tasks/a\\nb/task.",
    );
  });
});

describe("git processes", () => {
  const saved = process.env.PATH;
  afterEach(() => {
    process.env.PATH = saved;
  });

  it("are one ls-tree and one cat-file per load, whatever the number of files", async () => {
    const { head, repository } = await committed({ ...at("a", task), ...at("b", task), ...at("c/d", task) });
    const bin = await scratch();
    const record = join(bin, "calls");
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    await writeFile(join(bin, "git"), `#!/bin/sh\necho "$@" | cut -d' ' -f8 >> "${record}"\nexec ${real} "$@"\n`);
    await chmod(join(bin, "git"), 0o755);
    process.env.PATH = bin + ":" + (saved ?? "");
    await gitCatalog(formats, repository, head);
    expect((await readFile(record, "utf8")).trim().split("\n")).toEqual(["rev-parse", "ls-tree", "cat-file"]);
  });
});
