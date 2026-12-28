import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { filesystemCatalog, gitCatalog, gitRepository, type WorkspaceSnapshot } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { commit, git } from "../../../../test/git-fixture.js";
import { at, both, committed, task, type Files } from "../support/both.js";
import { formats } from "../support/workspace.js";

const snapshot = (loaded: { tasks?: unknown }) => loaded.tasks as WorkspaceSnapshot;

describe("a task's cases directory, from a working tree and from a commit alike", () => {
  it.each([
    ["ordinary files", { "x/cases/one.json": "{}", "x/cases/two.json": "[]" }],
    ["a nested directory", { "x/cases/deep/more/one.json": "{}", "x/cases/bad name/notes.md": "hi" }],
    [
      "task files inside it",
      {
        ...at("x/cases", task),
        ...at("x/cases/y", { "task.yaml": "driver: [" }),
        "x/cases/task.txt": new Uint8Array([255]),
      },
    ],
    // A commit's batch read refuses such a path, so this loads only if nothing under cases/ is read.
    ["a directory whose name holds a newline", at("x/cases/a\nb", task)],
  ] as [string, Files][])("is skipped when it holds %s", async (_, files) => {
    const plain = await both(at("x", task));
    const { disk, commit: committed, head } = await both({ ...at("x", task), ...files });
    expect(committed).toEqual({ tasks: { ...(disk.tasks as object), commit: head } });
    expect([...snapshot(disk).tasks.keys()]).toEqual(["x"]);
    expect(snapshot(disk).tasks.get("x")?.revision).toBe(snapshot(plain.disk).tasks.get("x")?.revision);
  });

  it("is walked as a namespace when no task files sit beside it", async () => {
    const files = { ...at("cases/x", task), ...at("support/cases/y", task), ...at("support/cases", task) };
    const { disk, commit: committed, head } = await both(files);
    expect(committed).toEqual({ tasks: { ...(disk.tasks as object), commit: head } });
    expect([...snapshot(disk).tasks.keys()].sort()).toEqual(["cases/x", "support/cases", "support/cases/y"]);
  });
});

it("skips a submodule entry inside a task's cases directory in a commit", async () => {
  const { root, head } = await committed(at("x", task));
  git(root, "update-index", "--add", "--cacheinfo", "160000," + head + ",tasks/x/cases/vendor");
  git(root, "commit", "-q", "-m", "Add a submodule");
  const loaded = await (await gitCatalog(formats, await gitRepository(root), "main")).snapshot();
  expect([...loaded.tasks.keys()]).toEqual(["x"]);
});

it("skips a cases submodule entry beside task files in a commit as the empty directory it leaves on disk", async () => {
  const { root, head } = await committed(at("x", task));
  git(root, "update-index", "--add", "--cacheinfo", "160000," + head + ",tasks/x/cases");
  git(root, "commit", "-q", "-m", "Add a submodule at cases");
  await mkdir(join(root, "tasks/x/cases"));
  const disk = await filesystemCatalog(formats, root).snapshot();
  const fromCommit = await (await gitCatalog(formats, await gitRepository(root), "main")).snapshot();
  expect([...disk.tasks.keys()]).toEqual(["x"]);
  expect(fromCommit).toEqual({ ...disk, commit: git(root, "rev-parse", "HEAD") });
});

describe("a symbolic link named cases beside task files", () => {
  async function linked() {
    const { root } = await committed(at("x", task));
    await mkdir(join(root, "elsewhere"));
    await symlink("../../elsewhere", join(root, "tasks/x/cases"));
    return root;
  }

  it("fails from a working tree", async () => {
    const root = await linked();
    await expect(filesystemCatalog(formats, root).snapshot()).rejects.toMatchObject({
      code: codes.invalid,
      message: expect.stringMatching(/Symlink not allowed: .*tasks\/x\/cases$/) as unknown,
    });
  });

  it("fails from a commit", async () => {
    const root = await linked();
    const head = commit(root);
    const label = head.slice(0, 12) + ":tasks";
    await expect(gitCatalog(formats, await gitRepository(root), head)).rejects.toMatchObject({
      code: codes.invalid,
      message: `${label}: Symlink not allowed: ${label}/x/cases`,
    });
  });
});
