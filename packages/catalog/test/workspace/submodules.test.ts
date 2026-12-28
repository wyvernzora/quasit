import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { filesystemCatalog, gitCatalog, gitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { commit, git, init, scratch } from "../../../../test/git-fixture.js";
import { at, committed, task, write, type Files } from "../support/both.js";
import { formats } from "../support/workspace.js";

/** A repository holding `files`, committed, standing in for a service that keeps its own tasks. */
async function service(files: Files) {
  const root = join(await scratch(), "service");
  init(root);
  await write(root, files);
  return { root, head: commit(root) };
}

/** A workspace with the service as a submodule at vendor/service and `mounts.yaml` mounting `path`. */
async function workspaceWith(serviceRoot: string, path: string) {
  const { root } = await committed(at("own", task), { "mounts.yaml": `tickets:\n  path: ${path}\n` });
  git(root, "submodule", "add", "-q", serviceRoot, "vendor/service");
  const head = commit(root, "Add the service");
  return { root, head };
}

const version = (text: string) => at("integrations/tasks/get", { ...task, "task.txt": text });

async function load(root: string, head: string) {
  return (await gitCatalog(formats, await gitRepository(root), head)).snapshot();
}

/** Delete every working tree, so a load can only read object stores. */
async function forget(root: string) {
  await rm(join(root, "vendor"), { recursive: true, force: true });
  await rm(join(root, "tasks"), { recursive: true, force: true });
}

const source = (snapshot: Awaited<ReturnType<typeof load>>) => snapshot.tasks.get("tickets/get")?.artifact.payload;

it("reads through a submodule entry at the commit it records, not at the store's newer head", async () => {
  const bundle = await service(version("one"));
  const { root, head: first } = await workspaceWith(bundle.root, "vendor/service/integrations/tasks");
  const disk = await filesystemCatalog(formats, root).snapshot();
  expect(await load(root, first)).toEqual({ ...disk, commit: first });
  await write(bundle.root, version("two"));
  commit(bundle.root);
  git(join(root, "vendor/service"), "fetch", "-q");
  git(join(root, "vendor/service"), "checkout", "-q", "origin/main");
  await forget(root);
  expect(source(await load(root, first))).toEqual({ source: "one" });
  git(root, "checkout", "-q", "--", ".");
  git(root, "submodule", "update", "-q", "--init");
  git(join(root, "vendor/service"), "checkout", "-q", "origin/main");
  const bumped = commit(root, "Bump the service");
  await forget(root);
  expect(source(await load(root, first))).toEqual({ source: "one" });
  expect(source(await load(root, bumped))).toEqual({ source: "two" });
  expect([...(await load(root, bumped)).tasks.keys()]).toEqual(["own", "tickets/get"]);
});

it("mounts a submodule's whole tree", async () => {
  const bundle = await service(at("get", { ...task, "task.txt": "root" }));
  const { root, head } = await workspaceWith(bundle.root, "vendor/service");
  await forget(root);
  expect(source(await load(root, head))).toEqual({ source: "root" });
});

it("finds the store under a linked worktree's git directory", async () => {
  const bundle = await service(version("one"));
  const { root, head } = await workspaceWith(bundle.root, "vendor/service/integrations/tasks");
  await forget(root);
  const modules = join(root, ".git/modules");
  await mkdir(join(root, ".git/worktrees/a"), { recursive: true });
  await mkdir(join(root, ".git/worktrees/b/modules/vendor"), { recursive: true });
  await rename(join(modules, "vendor/service"), join(root, ".git/worktrees/b/modules/vendor/service"));
  await rm(modules, { recursive: true });
  expect(source(await load(root, head))).toEqual({ source: "one" });
});

it.each([
  [
    "no store at all",
    async (root: string, bundle: string) => {
      await rm(join(root, ".git/modules"), { recursive: true });
      return git(bundle, "rev-parse", "HEAD");
    },
  ],
  [
    "a store without the recorded commit",
    async (root: string, bundle: string) => {
      await write(bundle, version("unfetched"));
      const unfetched = commit(bundle);
      git(root, "update-index", "--cacheinfo", "160000," + unfetched + ",vendor/service");
      git(root, "commit", "-q", "-m", "Record a commit the store lacks");
      return unfetched;
    },
  ],
  [
    "a recorded tag of a commit the store holds",
    (root: string) => {
      const checkout = join(root, "vendor/service");
      git(checkout, "tag", "-a", "-m", "A tag", "v1");
      const tag = git(checkout, "rev-parse", "v1");
      git(root, "update-index", "--cacheinfo", "160000," + tag + ",vendor/service");
      git(root, "commit", "-q", "-m", "Record a tag");
      return Promise.resolve(tag);
    },
  ],
])("fails with %s, naming the submodule and its commit", async (_, damage) => {
  const bundle = await service(version("one"));
  const { root } = await workspaceWith(bundle.root, "vendor/service/integrations/tasks");
  const recorded = await damage(root, bundle.root);
  await forget(root);
  const head = git(root, "rev-parse", "HEAD");
  await expect(load(root, head)).rejects.toMatchObject({
    code: codes.invalid,
    message:
      `${head.slice(0, 12)}:mounts.yaml: No store of the submodule at vendor/service holds its commit ` +
      `${recorded.slice(0, 12)}: the submodule must be cloned with its name equal to its path`,
  });
});

it("refuses a second submodule entry inside the first", async () => {
  const inner = await service(version("inner"));
  const outer = join(await scratch(), "outer");
  init(outer);
  await write(outer, { "README.md": "outer" });
  git(outer, "submodule", "add", "-q", inner.root, "nested");
  const outerHead = commit(outer);
  const { root, head } = await workspaceWith(outer, "vendor/service/nested/integrations/tasks");
  git(root, "submodule", "update", "-q", "--init", "--recursive");
  await forget(root);
  await expect(load(root, head)).rejects.toMatchObject({
    code: codes.invalid,
    message: `${head.slice(0, 12)}:mounts.yaml: A mount may cross only one submodule entry: ${outerHead.slice(0, 12)}:nested`,
  });
});
