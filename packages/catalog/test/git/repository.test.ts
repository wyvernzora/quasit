import { execFileSync } from "node:child_process";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { GitError, gitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { commit, feed, git, init, scratch } from "../../../../test/git-fixture.js";
import { git as readerGit } from "../../src/git/command.js";

/** A repository with two commits on main, a tag on the first and a branch `other` off it. */
async function history() {
  const root = join(await scratch(), "repo");
  init(root);
  await mkdir(join(root, "tasks"));
  await writeFile(join(root, "tasks/a.txt"), "one");
  const first = commit(root);
  git(root, "tag", "v1");
  git(root, "branch", "other");
  await writeFile(join(root, "tasks/a.txt"), "two");
  const second = commit(root);
  return { root, first, second, repository: await gitRepository(root) };
}

describe("resolve", () => {
  it("names the commit of a branch, a tag and a full object name", async () => {
    const { first, second, repository } = await history();
    expect(await repository.resolve("main")).toBe(second);
    expect(await repository.resolve("v1")).toBe(first);
    expect(await repository.resolve(first)).toBe(first);
    expect(second).toMatch(/^[0-9a-f]{40}$/);
  });

  it.each([
    ["an unknown name", "nowhere"],
    ["a blob's name", "main:tasks/a.txt"],
    ["a name beginning with a dash", "--all"],
    ["a range", "main..other"],
    ["an empty name", ""],
  ])("refuses %s", async (_, name) => {
    const { repository } = await history();
    const result = repository.resolve(name);
    await expect(result).rejects.toMatchObject({ code: codes.invalid });
    await expect(result).rejects.toThrow("Not a commit: " + JSON.stringify(name));
  });

  it("refuses a name that reads the index or a tree path, even where git would find a commit", async () => {
    const { root, repository } = await history();
    // `<name>^{commit}` reads `:dep` as the path `dep^{commit}`, so these gitlinks are what git finds.
    const absent = "0123456789abcdef0123456789abcdef01234567";
    git(root, "update-index", "--add", "--cacheinfo", "160000," + absent + ",dep^{commit}");
    expect(git(root, "rev-parse", "--verify", ":dep^{commit}")).toBe(absent);
    // Commit the index as it is: `git add -A` would drop a gitlink with no checkout.
    git(root, "commit", "-q", "-m", "Record a gitlink");
    expect(git(root, "rev-parse", "--verify", "main:dep^{commit}")).toBe(absent);
    for (const name of [":dep", ":0:dep", "main:dep", "HEAD:dep"]) {
      await expect(repository.resolve(name)).rejects.toMatchObject({
        code: codes.invalid,
        message: expect.stringContaining("Not a commit: " + JSON.stringify(name)) as unknown,
      });
    }
  });

  it("reads a name beginning with a dash as a revision, never as an option", async () => {
    const { root, first, repository } = await history();
    git(root, "update-ref", "refs/heads/-x", first);
    expect(await repository.resolve("-x")).toBe(first);
  });
});

describe("branch", () => {
  it("names the local branch of a branch name, of HEAD on it and of a symbolic ref to it", async () => {
    const { root, repository } = await history();
    git(root, "symbolic-ref", "refs/heads/alias", "refs/heads/other");
    expect(await repository.branch("main")).toBe("refs/heads/main");
    expect(await repository.branch("refs/heads/other")).toBe("refs/heads/other");
    expect(await repository.branch("HEAD")).toBe("refs/heads/main");
    expect(await repository.branch("alias")).toBe("refs/heads/other");
  });

  it("answers nothing for a tag, a remote-tracking ref, an object name, a detached HEAD or a tag a branch shares", async () => {
    const { root, first, repository } = await history();
    git(root, "update-ref", "refs/remotes/origin/main", first);
    expect(await repository.branch("v1")).toBeUndefined();
    expect(await repository.branch("origin/main")).toBeUndefined();
    expect(await repository.branch(first)).toBeUndefined();
    expect(await repository.branch("main~1")).toBeUndefined();
    // Where a tag and a branch share a name, git resolves the tag.
    git(root, "tag", "other", "main");
    expect(await repository.resolve("other")).toBe(git(root, "rev-parse", "refs/tags/other"));
    expect(await repository.branch("other")).toBeUndefined();
    git(root, "checkout", "-q", "--detach");
    expect(await repository.branch("HEAD")).toBeUndefined();
  });

  it("names a branch whose name ends in a no-break space, not the branch without it", async () => {
    const { root, first, second, repository } = await history();
    git(root, "update-ref", "refs/heads/main\u00a0", first);
    expect(await repository.resolve("main\u00a0")).toBe(first);
    expect(await repository.branch("main\u00a0")).toBe("refs/heads/main\u00a0");
    expect(await repository.branch("main")).toBe("refs/heads/main");
    expect(await repository.resolve("main")).toBe(second);
  });

  it.each([
    ["an unknown name", "nowhere"],
    ["a blob's name", "main:tasks/a.txt"],
    ["a name beginning with a dash", "--all"],
  ])("refuses %s as resolve does", async (_, name) => {
    const { repository } = await history();
    const result = repository.branch(name);
    await expect(result).rejects.toMatchObject({ code: codes.invalid });
    await expect(result).rejects.toThrow("Not a commit: " + JSON.stringify(name));
  });
});

describe("object names", () => {
  it("are 64 characters in a SHA-256 repository, where a 40-character prefix is refused", async () => {
    const root = join(await scratch(), "repo");
    init(root, "--object-format=sha256");
    await mkdir(join(root, "tasks"));
    await writeFile(join(root, "tasks/a.txt"), "one");
    const head = commit(root);
    const repository = await gitRepository(root);
    expect(head).toMatch(/^[0-9a-f]{64}$/);
    expect(await repository.resolve("main")).toBe(head);
    expect(await repository.tree(head, "tasks")).toHaveLength(2);
    const prefix = head.slice(0, 40);
    await expect(repository.tree(prefix, "tasks")).rejects.toThrow("Expected a full object name: " + prefix);
    await expect(repository.read(prefix, ["tasks/a.txt"])).rejects.toThrow("Expected a full object name: " + prefix);
    await expect(repository.holds(prefix)).rejects.toThrow("Expected a full object name: " + prefix);
  });

  it.each([
    ["an abbreviated name", (commit: string) => commit.slice(0, 12)],
    ["a ref name", () => "main"],
  ])("refuses %s where a full one is required", async (_, name) => {
    const { first, repository } = await history();
    await expect(repository.tree(name(first), "tasks")).rejects.toThrow("Expected a full object name: " + name(first));
    await expect(repository.read(name(first), ["tasks/a.txt"])).rejects.toThrow(
      "Expected a full object name: " + name(first),
    );
  });

  it("are 40 characters in a SHA-1 repository, where a 64-character name is refused", async () => {
    const { first, repository } = await history();
    const long = first + "0".repeat(24);
    await expect(repository.tree(long, "tasks")).rejects.toThrow("Expected a full object name: " + long);
    await expect(repository.read(long, ["tasks/a.txt"])).rejects.toThrow("Expected a full object name: " + long);
    // git itself reads only the first 40 characters of this name and finds the commit.
    await expect(repository.holds(long)).rejects.toThrow("Expected a full object name: " + long);
  });
});

describe("holds", () => {
  it("answers whether the store holds a commit, and not for a tag or a tree of that name", async () => {
    const { root, first, repository } = await history();
    git(root, "tag", "-a", "-m", "Annotated", "v2");
    expect(await repository.holds(first)).toBe(true);
    expect(await repository.holds("0123456789abcdef0123456789abcdef01234567")).toBe(false);
    expect(await repository.holds(git(root, "rev-parse", "v2"))).toBe(false);
    expect(await repository.holds(git(root, "rev-parse", "main^{tree}"))).toBe(false);
  });

  it("answers false once a commit has been collected", async () => {
    const { root, second, repository } = await history();
    git(root, "reset", "-q", "--hard", "other");
    git(root, "tag", "-d", "v1");
    git(root, "reflog", "expire", "--expire=now", "--all");
    git(root, "gc", "-q", "--prune=now");
    expect(await repository.holds(second)).toBe(false);
  });

  it("rejects when the store cannot be read, rather than answering false", async () => {
    const { root, first, repository } = await history();
    await rm(join(root, ".git/objects"), { recursive: true });
    await expect(repository.holds(first)).rejects.toMatchObject({ code: codes.invalid });
  });

  // Permissions do not bind root, who would read the object anyway.
  it.skipIf(process.getuid?.() === 0)("rejects when the commit's loose object cannot be read", async () => {
    const { root, first, repository } = await history();
    await chmod(join(root, ".git/objects", first.slice(0, 2), first.slice(2)), 0o000);
    await expect(repository.holds(first)).rejects.toMatchObject({
      code: codes.invalid,
      message: "git cat-file: error: unable to open loose object " + first + ": Permission denied",
    });
  });

  it("rejects when the store that a clone borrows the commit from is gone", async () => {
    const { root, first } = await history();
    const clone = join(await scratch(), "clone");
    git(root, "clone", "-q", "--shared", root, clone);
    const repository = await gitRepository(clone);
    expect(await repository.holds(first)).toBe(true);
    await rm(join(root, ".git/objects"), { recursive: true });
    await expect(repository.holds(first)).rejects.toMatchObject({
      code: codes.invalid,
      message: expect.stringMatching(
        /^git cat-file: error: object directory .* does not exist; check .*alternates$/,
      ) as unknown,
    });
  });
});

it("answers ancestry both ways and refuses a commit the repository does not hold", async () => {
  const { first, second, repository } = await history();
  expect(await repository.isAncestor(first, second)).toBe(true);
  expect(await repository.isAncestor(second, first)).toBe(false);
  const absent = "0123456789abcdef0123456789abcdef01234567";
  await expect(repository.isAncestor(absent, second)).rejects.toMatchObject({ code: codes.invalid });
  await expect(repository.isAncestor(first, absent)).rejects.toThrow(/Not a commit/);
});

it("refuses an ancestry question when a commit between the two cannot be read", async () => {
  const { root, first, second } = await history();
  await writeFile(join(root, "tasks/a.txt"), "three");
  const third = commit(root);
  // Removing the loose object fails unless the fixture left it unpacked.
  await rm(join(root, ".git/objects", second.slice(0, 2), second.slice(2)));
  await expect((await gitRepository(root)).isAncestor(first, third)).rejects.toMatchObject({
    code: codes.invalid,
    message: "git merge-base: error: Could not read " + second,
  });
});

it("lists the trees on the way to a nested path and the entries at and below it, nothing beside them", async () => {
  const { root } = await history();
  await mkdir(join(root, "tasks/x/y"), { recursive: true });
  await writeFile(join(root, "tasks/x/y/b.txt"), "b");
  const head = commit(root);
  const object = (path: string) => git(root, "rev-parse", head + ":" + path);
  expect(await (await gitRepository(root)).tree(head, "tasks/x")).toEqual([
    { mode: "040000", object: object("tasks"), path: "tasks" },
    { mode: "040000", object: object("tasks/x"), path: "tasks/x" },
    { mode: "040000", object: object("tasks/x/y"), path: "tasks/x/y" },
    { mode: "100644", object: object("tasks/x/y/b.txt"), path: "tasks/x/y/b.txt" },
  ]);
});

it("reports a clone of depth one as shallow and a full clone as not", async () => {
  const { root } = await history();
  const base = await scratch();
  git(base, "clone", "-q", "--depth=1", "file://" + root, "shallow");
  git(base, "clone", "-q", "file://" + root, "full");
  expect(await (await gitRepository(join(base, "shallow"))).shallow()).toBe(true);
  expect(await (await gitRepository(join(base, "full"))).shallow()).toBe(false);
});

describe("opening", () => {
  it("opens a bare repository", async () => {
    const { root, second } = await history();
    const bare = join(await scratch(), "bare.git");
    git(root, "clone", "-q", "--bare", root, bare);
    expect(await (await gitRepository(bare)).resolve("main")).toBe(second);
  });

  it("refuses a .git file and says to give the repository's root", async () => {
    const { root } = await history();
    const linked = join(await scratch(), "linked");
    git(root, "worktree", "add", "-q", linked, "other");
    await expect(gitRepository(linked)).rejects.toMatchObject({
      code: codes.invalid,
      message: join(linked, ".git") + " is a file, not a directory; give the repository's root instead",
    });
  });

  it("refuses a directory with objects but no HEAD", async () => {
    const root = await scratch();
    await mkdir(join(root, "objects"));
    await expect(gitRepository(root)).rejects.toMatchObject({
      code: codes.invalid,
      message: root + " is not a git repository: it has no .git directory, HEAD and objects",
    });
  });

  it("refuses a directory that is no repository, naming it", async () => {
    const empty = await scratch();
    await expect(gitRepository(empty)).rejects.toMatchObject({
      code: codes.invalid,
      message: empty + " is not a git repository: it has no .git directory, HEAD and objects",
    });
  });
});

it("carries git's own first line when a command fails", async () => {
  const { root, repository } = await history();
  git(root, "config", "core.repositoryformatversion", "1");
  git(root, "config", "extensions.futureThing", "on");
  await expect(repository.shallow()).rejects.toMatchObject({
    code: codes.invalid,
    message: "git rev-parse: fatal: unknown repository extension found:",
  });
});

it("marks the error of a failed git command, and only that, as a GitError", async () => {
  const { root, first, repository } = await history();
  await expect(repository.resolve("nowhere")).rejects.toBeInstanceOf(GitError);
  await expect(repository.branch("nowhere")).rejects.toBeInstanceOf(GitError);
  // The catalog's own refusals are not git's.
  for (const refused of [repository.resolve("main:tasks"), repository.holds("0123")]) {
    await expect(refused).rejects.toMatchObject({ code: codes.invalid });
    await expect(refused).rejects.not.toBeInstanceOf(GitError);
  }
  await writeFile(join(root, ".git/objects/info/alternates"), join(root, "gone") + "\n");
  await expect(repository.holds(first)).rejects.toBeInstanceOf(GitError);
  git(root, "config", "core.repositoryformatversion", "1");
  git(root, "config", "extensions.futureThing", "on");
  await expect(repository.shallow()).rejects.toBeInstanceOf(GitError);
});

describe("hardening", () => {
  it("runs no program that the repository's own config names", async () => {
    const { root, first, repository } = await history();
    const markers = join(await scratch(), "markers");
    await mkdir(markers);
    const hook = join(markers, "hook.sh");
    await writeFile(hook, `#!/bin/sh\ntouch "${markers}/ran-$1"\ncat\n`);
    await chmod(hook, 0o755);
    git(root, "config", "core.fsmonitor", hook + " fsmonitor");
    git(root, "config", "core.pager", hook + " pager");
    git(root, "config", "pager.cat-file", hook + " cat-file");
    // Arm the fixture: plain git reading the index runs the monitor.
    feed(root, ":tasks/a.txt\n", "cat-file", "--batch");
    expect(await readFile(join(markers, "ran-fsmonitor"))).toBeDefined();
    await rm(join(markers, "ran-fsmonitor"));
    await repository.resolve("main");
    await repository.isAncestor(first, "main");
    await repository.shallow();
    const tree = await repository.tree(first, "tasks");
    const [text] = await repository.read(first, ["tasks/a.txt"]);
    expect(execFileSync("ls", [markers], { encoding: "utf8" }).trim()).toBe("hook.sh");
    expect(tree).toHaveLength(2);
    expect(Buffer.from(text ?? "").toString()).toBe("one");
  });

  it("reads a blob's own text past a replace ref", async () => {
    const { root, first, repository } = await history();
    const original = git(root, "rev-parse", first + ":tasks/a.txt");
    const forged = feed(root, "forged", "hash-object", "-w", "--stdin");
    git(root, "replace", original, forged);
    expect(git(root, "cat-file", "-p", first + ":tasks/a.txt")).toBe("forged");
    expect(Buffer.from((await repository.read(first, ["tasks/a.txt"]))[0] ?? "").toString()).toBe("one");
  });

  it("answers ancestry from the commits themselves, past a grafts file", async () => {
    const { root, first, second, repository } = await history();
    await writeFile(join(root, ".git/info/grafts"), second + "\n");
    expect(git(root, "-c", "advice.graftFileDeprecated=false", "rev-list", "--count", second)).toBe("1");
    expect(await repository.isAncestor(first, second)).toBe(true);
  });

  it("refuses to request a path ending in a carriage return, which could read another file", async () => {
    const { root, repository } = await history();
    await writeFile(join(root, "tasks/a.txt\r"), "other");
    const head = commit(root);
    await expect(repository.read(head, ["tasks/a.txt\r"])).rejects.toThrow(
      "Refusing a path with a carriage return: " + head.slice(0, 12) + ":tasks/a.txt\\r",
    );
  });

  it("refuses to read a path that names a tree", async () => {
    const { first, repository } = await history();
    await expect(repository.read(first, ["tasks"])).rejects.toThrow(
      "Expected a blob at " + first.slice(0, 12) + ":tasks",
    );
  });

  it("rejects a blob the object store no longer holds as a GitError, and a tree at the path as no GitError", async () => {
    const { root, first, repository } = await history();
    const blob = git(root, "rev-parse", first + ":tasks/a.txt");
    await rm(join(root, ".git/objects", blob.slice(0, 2), blob.slice(2)));
    const missing = repository.read(first, ["tasks/a.txt"]);
    await expect(missing).rejects.toBeInstanceOf(GitError);
    await expect(missing).rejects.toThrow("git cat-file: No object at " + first.slice(0, 12) + ":tasks/a.txt");
    await expect(repository.read(first, ["tasks"])).rejects.not.toBeInstanceOf(GitError);
  });

  it("refuses to request a path with a newline", async () => {
    const { first, repository } = await history();
    await expect(repository.read(first, ["tasks/a.txt\nmain:tasks/a.txt"])).rejects.toThrow(
      "Refusing a path with a newline: " + first.slice(0, 12) + ":tasks/a.txt\\nmain:tasks/a.txt",
    );
  });

  it("refuses every transport, past a repository config that allows them all", async () => {
    const { root: source } = await history();
    const root = join(await scratch(), "reader");
    init(root);
    git(root, "config", "protocol.allow", "always");
    git(root, "config", "protocol.file.allow", "always");
    const fetch = ["fetch", "-q", source, "main"];
    // Arm the fixture: plain git, given only the repository's own config, fetches.
    const env = { PATH: process.env.PATH ?? "", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
    execFileSync("git", ["-C", root, ...fetch], { env });
    await expect(readerGit(join(root, ".git"), fetch)).rejects.toMatchObject({
      code: codes.invalid,
      message: "git fetch: fatal: transport 'file' not allowed",
    });
  });
});

describe("the environment git runs in", () => {
  const saved = { PATH: process.env.PATH, HOME: process.env.HOME };
  afterEach(() => {
    process.env.PATH = saved.PATH;
    if (saved.HOME === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = saved.HOME;
    }
    delete process.env.QUASIT_LEAK;
  });

  it("refuses an ancestry answer of 1 that comes with an error", async () => {
    const { first, second, repository } = await history();
    const bin = await scratch();
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    await writeFile(
      join(bin, "git"),
      `#!/bin/sh\ncase " $* " in *" merge-base "*) echo "error: Could not read x" >&2; exit 1;; esac\nexec ${real} "$@"\n`,
    );
    await chmod(join(bin, "git"), 0o755);
    process.env.PATH = bin + ":" + (saved.PATH ?? "");
    await expect(repository.isAncestor(first, second)).rejects.toMatchObject({
      code: codes.invalid,
      message: "git merge-base: error: Could not read x",
    });
    await expect(repository.isAncestor(first, second)).rejects.toBeInstanceOf(GitError);
  });

  it("is only PATH and the hardening variables, with the hardening flags before every command", async () => {
    const { repository } = await history();
    const bin = await scratch();
    const record = join(bin, "record");
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    await writeFile(
      join(bin, "git"),
      `#!/bin/sh\nenv > "${record}.env"\necho "$@" > "${record}.args"\nexec ${real} "$@"\n`,
    );
    await chmod(join(bin, "git"), 0o755);
    process.env.PATH = bin + ":" + (saved.PATH ?? "");
    process.env.QUASIT_LEAK = "secret";
    process.env.HOME = "/home/leak";
    expect(await repository.shallow()).toBe(false);
    const shell = new Set(["PWD", "OLDPWD", "SHLVL", "_"]);
    const names = (await readFile(record + ".env", "utf8")).split("\n").filter(Boolean);
    expect(
      names
        .map(line => line.split("=")[0] ?? "")
        .filter(name => !shell.has(name))
        .sort(),
    ).toEqual([
      "GIT_ALLOW_PROTOCOL",
      "GIT_CONFIG_COUNT",
      "GIT_CONFIG_GLOBAL",
      "GIT_CONFIG_KEY_0",
      "GIT_CONFIG_NOSYSTEM",
      "GIT_CONFIG_VALUE_0",
      "GIT_GRAFT_FILE",
      "GIT_NO_LAZY_FETCH",
      "GIT_NO_REPLACE_OBJECTS",
      "GIT_TERMINAL_PROMPT",
      "PATH",
    ]);
    expect(names).toEqual(expect.arrayContaining(["GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null"]));
    expect(names).toEqual(expect.arrayContaining(["GIT_TERMINAL_PROMPT=0", "GIT_NO_LAZY_FETCH=1"]));
    expect(names).toEqual(expect.arrayContaining(["GIT_ALLOW_PROTOCOL="]));
    expect(names).toEqual(expect.arrayContaining(["GIT_GRAFT_FILE=/dev/null", "GIT_CONFIG_COUNT=1"]));
    expect(names).toEqual(
      expect.arrayContaining(["GIT_CONFIG_KEY_0=advice.graftFileDeprecated", "GIT_CONFIG_VALUE_0=false"]),
    );
    const args = (await readFile(record + ".args", "utf8")).trim();
    expect(args).toMatch(
      /^--no-pager --git-dir=(\S+) --work-tree=\/ -c safe\.directory=\1 -c core\.fsmonitor=false -c core\.hooksPath=\/dev\/null -c i18n\.commitEncoding=UTF-8 -c core\.filesRefLockTimeout=1000 -c core\.splitIndex=false -c reftable\.lockTimeout=1000 rev-parse/,
    );
  });
});

it("reads a submodule's git directory after its checkout is gone", async () => {
  const { root, second } = await history();
  const parent = join(await scratch(), "parent");
  init(parent);
  git(parent, "submodule", "add", "-q", root, "vendor/sub");
  commit(parent);
  await rm(join(parent, "vendor"), { recursive: true });
  const repository = await gitRepository(join(parent, ".git/modules/vendor/sub"));
  expect(await repository.resolve("HEAD")).toBe(second);
  expect(await repository.tree(second, "tasks")).toEqual([
    { mode: "040000", object: git(root, "rev-parse", second + ":tasks"), path: "tasks" },
    { mode: "100644", object: git(root, "rev-parse", second + ":tasks/a.txt"), path: "tasks/a.txt" },
  ]);
});
