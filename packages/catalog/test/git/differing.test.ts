import { chmod, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { GitError, gitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { commit, git, init, scratch } from "../../../../test/git-fixture.js";

/** A new repository, `init` taking `options`. */
async function repository(...options: string[]) {
  const root = join(await scratch(), "repo");
  init(root, ...options);
  return root;
}

/** Write each path's text, or remove it for `null`, and commit the working tree. */
async function change(root: string, files: Record<string, string | null>) {
  for (const [path, text] of Object.entries(files)) {
    const file = join(root, path);
    if (text === null) {
      await rm(file, { recursive: true, force: true });
    } else {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
    }
  }
  return commit(root);
}

const yaml = "tasks/a/task.yaml";

describe("differing", () => {
  it("names the paths given whose content changed, sorted, and no other", async () => {
    const root = await repository();
    const files = {
      [yaml]: "one",
      "tasks/b/task.yaml": "same",
      "tasks/c/task.yaml": "one",
      "tasks/d/task.yaml": "one",
    };
    const from = await change(root, files);
    const to = await change(root, { [yaml]: "two", "tasks/c/task.yaml": "two", "tasks/d/task.yaml": "two" });
    const repo = await gitRepository(root);
    const given = ["tasks/c/task.yaml", "tasks/b/task.yaml", yaml];
    expect(await repo.differing(from, to, given)).toEqual([yaml, "tasks/c/task.yaml"]);
    expect(await repo.differing(to, from, given)).toEqual([yaml, "tasks/c/task.yaml"]);
    expect(await repo.differing(from, from, given)).toEqual([]);
    expect(await repo.differing(from, to, [])).toEqual([]);
  });

  const ts = "tasks/a/task.ts";
  it.each<[string, string, (root: string) => Promise<void>]>([
    ["other content", yaml, root => writeFile(join(root, yaml), "two")],
    ["other mode", yaml, root => chmod(join(root, yaml), 0o755)],
    ["a file removed", yaml, root => rm(join(root, yaml))],
    ["a file added", "tasks/a/task.md", root => writeFile(join(root, "tasks/a/task.md"), "new")],
    [
      "a file that became a directory",
      yaml,
      async root => {
        await rm(join(root, yaml));
        await mkdir(join(root, yaml));
        await writeFile(join(root, yaml, "inner"), "one");
      },
    ],
    [
      "a directory that became a file",
      ts,
      async root => {
        await rm(join(root, ts), { recursive: true });
        await writeFile(join(root, ts), "one");
      },
    ],
    [
      "a file that became a link",
      yaml,
      async root => {
        await rm(join(root, yaml));
        await symlink("one", join(root, yaml));
      },
    ],
  ])("names a path whose file differs by %s", async (_, path, alter) => {
    const root = await repository();
    // The directory holds a file of the same content, so only the kind of entry tells it apart.
    const from = await change(root, { [yaml]: "one", [ts + "/inner"]: "one" });
    await alter(root);
    const to = commit(root);
    expect(await (await gitRepository(root)).differing(from, to, [path])).toEqual([path]);
  });

  it("names a file that became a submodule entry", async () => {
    const root = await repository();
    const from = await change(root, { [yaml]: "one" });
    git(root, "rm", "-q", "--cached", yaml);
    git(root, "update-index", "--add", "--cacheinfo", "160000," + from + "," + yaml);
    // Commit the index as it is: `git add -A` would drop a gitlink with no checkout.
    git(root, "commit", "-q", "-m", "Record a gitlink");
    const to = git(root, "rev-parse", "HEAD");
    expect(git(root, "ls-tree", to, yaml)).toMatch(/^160000 commit /);
    expect(await (await gitRepository(root)).differing(from, to, [yaml])).toEqual([yaml]);
  });

  it("names a submodule entry that records another commit in the second tree", async () => {
    const root = await repository();
    const recorded = await change(root, { "tasks/b/task.yaml": "one" });
    const other = await change(root, { "tasks/b/task.yaml": "two" });
    git(root, "update-index", "--add", "--cacheinfo", "160000," + recorded + "," + yaml);
    git(root, "commit", "-q", "-m", "Record a gitlink");
    const from = git(root, "rev-parse", "HEAD");
    git(root, "update-index", "--cacheinfo", "160000," + other + "," + yaml);
    git(root, "commit", "-q", "-m", "Record another commit");
    const to = git(root, "rev-parse", "HEAD");
    expect(git(root, "ls-tree", to, yaml)).toBe("160000 commit " + other + "\t" + yaml);
    expect(await (await gitRepository(root)).differing(from, to, [yaml])).toEqual([yaml]);
  });

  it("reads the name of an annotated tag as the commit it names", async () => {
    const root = await repository();
    const from = await change(root, { [yaml]: "one" });
    const to = await change(root, { [yaml]: "two" });
    git(root, "tag", "-a", "-m", "Annotated", "v1", from);
    const tag = git(root, "rev-parse", "v1");
    expect(tag).not.toBe(from);
    const repo = await gitRepository(root);
    expect(await repo.differing(tag, to, [yaml])).toEqual([yaml]);
    expect(await repo.differing(tag, from, [yaml])).toEqual([]);
  });

  it("compares the two trees alone, so a file changed and changed back is the same", async () => {
    const root = await repository();
    const from = await change(root, { [yaml]: "one" });
    const between = await change(root, { [yaml]: "two" });
    const to = await change(root, { [yaml]: "one" });
    const repo = await gitRepository(root);
    expect(await repo.differing(from, between, [yaml])).toEqual([yaml]);
    expect(await repo.differing(from, to, [yaml])).toEqual([]);
  });

  it("names both paths of a moved file, with no rename detection", async () => {
    const root = await repository();
    const from = await change(root, { [yaml]: "one\n".repeat(20) });
    const to = await change(root, { [yaml]: null, "tasks/b/task.yaml": "one\n".repeat(20) });
    const paths = ["tasks/b/task.yaml", yaml];
    expect(await (await gitRepository(root)).differing(from, to, paths)).toEqual([yaml, "tasks/b/task.yaml"]);
  });

  it("finds no file at a path in neither commit, or at one that is a directory in both", async () => {
    const root = await repository();
    const from = await change(root, { [yaml]: "one" });
    const to = await change(root, { [yaml]: "two" });
    const repo = await gitRepository(root);
    expect(await repo.differing(from, to, ["tasks/z/task.yaml", "tasks/a", "tasks", "tasks/a/"])).toEqual([]);
  });

  it("matches odd paths exactly, none of them read as a pathspec", async () => {
    const root = await repository();
    const odd = ["tasks/a b/task.yaml", "tasks/é/task.yaml", "tasks/new\nline/task.yaml", 'tasks/"q"\t/task.yaml'];
    const glob = "tasks/*/task.yaml";
    const from = await change(root, { ...Object.fromEntries(odd.map(path => [path, "one"])), [glob]: "same" });
    const to = await change(root, Object.fromEntries(odd.map(path => [path, "two"])));
    const repo = await gitRepository(root);
    expect(await repo.differing(from, to, [glob, ...odd])).toEqual([...odd].sort());
    expect(await repo.differing(from, to, [glob, ":(glob)tasks/**", "tasks/a?b/task.yaml"])).toEqual([]);
  });

  it("compares in a SHA-256 repository", async () => {
    const root = await repository("--object-format=sha256");
    const from = await change(root, { [yaml]: "one", "tasks/b/task.yaml": "same" });
    const to = await change(root, { [yaml]: "two" });
    expect(to).toMatch(/^[0-9a-f]{64}$/);
    expect(await (await gitRepository(root)).differing(from, to, ["tasks/b/task.yaml", yaml])).toEqual([yaml]);
  });

  it("refuses a name that is no full object name of the repository's format", async () => {
    const root = await repository();
    const from = await change(root, { [yaml]: "one" });
    const repo = await gitRepository(root);
    for (const name of ["main", from.slice(0, 12), "a".repeat(64), from + "^"]) {
      for (const [a, b] of [
        [name, from],
        [from, name],
      ] as const) {
        const result = repo.differing(a, b, [yaml]);
        await expect(result).rejects.toMatchObject({
          code: codes.invalid,
          message: "Expected a full object name: " + name,
        });
        await expect(result).rejects.not.toBeInstanceOf(GitError);
      }
    }
  });

  it("rejects as a GitError a commit the repository does not hold, and an object that is no commit", async () => {
    const root = await repository();
    const from = await change(root, { [yaml]: "one" });
    const repo = await gitRepository(root);
    for (const name of [
      "0".repeat(40),
      git(root, "rev-parse", from + "^{tree}"),
      git(root, "rev-parse", from + ":" + yaml),
    ]) {
      for (const [a, b] of [
        [name, from],
        [from, name],
      ] as const) {
        await expect(repo.differing(a, b, [yaml])).rejects.toBeInstanceOf(GitError);
      }
    }
  });
});
