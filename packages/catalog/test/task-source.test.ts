import { rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { gitCatalog, type GitRepository, gitRepository, taskSources } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { commit, git, init, scratch } from "../../../test/git-fixture.js";

import { at, committed, task, write } from "./both.js";
import { formats, metadata } from "./workspace.js";

/** Text a load could change if it trimmed, normalised line endings or dropped a byte order mark. */
const exact = "﻿export default (input: object) => input;\r\n\t  \n";

/** The files of the task called `name` in the map of every task at `commit`. */
const taskSource = async (repository: GitRepository, commit: string, name: string) =>
  (await taskSources(formats, repository, commit)).get(name);

const files = (manifest: string, text: string) => [
  { name: "task.yaml", text: manifest },
  { name: "task.txt", text },
];

it("returns a workspace task's manifest and implementation byte for byte, found by its name", async () => {
  const renamed = metadata + "name: support/elsewhere\n";
  const { head, repository } = await committed({
    ...at("support/route", { "task.yaml": metadata, "task.txt": exact }),
    ...at("x", { "task.yaml": renamed, "task.txt": "renamed" }),
  });
  expect([...(await taskSources(formats, repository, head)).keys()].sort()).toEqual([
    "support/elsewhere",
    "support/route",
  ]);
  expect(await taskSource(repository, head, "support/route")).toEqual(files(metadata, exact));
  expect(await taskSource(repository, head, "support/elsewhere")).toEqual(files(renamed, "renamed"));
  expect(await taskSource(repository, head, "x")).toBeUndefined();
  expect(await taskSource(repository, head, "support")).toBeUndefined();
});

it("returns a workflow's files, found by its name below workflows/", async () => {
  const { head, repository } = await committed(at("x", task), {
    ...at("workflows/triage/review", { "task.yaml": metadata, "task.txt": exact }),
  });
  expect(await taskSource(repository, head, "triage/review")).toEqual(files(metadata, exact));
  expect(await taskSource(repository, head, "workflows/triage/review")).toBeUndefined();
});

it("returns a mounted task from a plain directory of the commit", async () => {
  const { head, repository } = await committed(at("own", task), {
    "mounts.yaml": "tickets:\n  path: vendor/bundle\n",
    ...at("vendor/bundle/get", { "task.yaml": metadata, "task.txt": exact }),
  });
  expect(await taskSource(repository, head, "tickets/get")).toEqual(files(metadata, exact));
});

it("returns a mounted task through a submodule entry at the commit the entry records", async () => {
  const service = join(await scratch(), "service");
  init(service);
  await write(service, at("tasks/get", { "task.yaml": metadata, "task.txt": exact }));
  commit(service);
  const { root, repository } = await committed(at("own", task), {
    "mounts.yaml": "tickets:\n  path: vendor/service/tasks\n",
  });
  git(root, "submodule", "add", "-q", service, "vendor/service");
  const first = commit(root, "Add the service");
  await write(service, at("tasks/get", { "task.yaml": metadata, "task.txt": "newer" }));
  commit(service);
  git(join(root, "vendor/service"), "pull", "-q");
  const bumped = commit(root, "Bump the service");
  await rm(join(root, "vendor"), { recursive: true });
  expect(await taskSource(repository, first, "tickets/get")).toEqual(files(metadata, exact));
  expect(await taskSource(repository, bumped, "tickets/get")).toEqual(files(metadata, "newer"));
});

it("returns the older text at an older commit after newer commits changed and deleted the task", async () => {
  const { root, put, head: first, repository } = await committed({ ...at("x", task), ...at("y", task) });
  await put("x/task.txt", "changed");
  const second = commit(root);
  await rm(join(root, "tasks/x"), { recursive: true });
  const third = commit(root);
  expect(await taskSource(repository, first, "x")).toEqual(files(metadata, task["task.txt"]));
  expect(await taskSource(repository, second, "x")).toEqual(files(metadata, "changed"));
  expect(await taskSource(repository, third, "x")).toBeUndefined();
  expect(await taskSource(repository, third, "y")).toEqual(files(metadata, task["task.txt"]));
});

it("reads the commit and never the working tree", async () => {
  const { put, head, repository } = await committed(at("x", task));
  await put("x/task.txt", "uncommitted");
  await put("z/task.yaml", metadata);
  await put("z/task.txt", "uncommitted");
  expect(await taskSource(repository, head, "x")).toEqual(files(metadata, task["task.txt"]));
  expect(await taskSource(repository, head, "z")).toBeUndefined();
});

it("rejects a commit the repository does not hold and one whose tasks do not load, as the catalog does", async () => {
  const { root, put, repository } = await committed(at("a", task));
  const absent = "0123456789abcdef0123456789abcdef01234567";
  const missing = taskSources(formats, repository, absent);
  await expect(missing).rejects.toMatchObject({ code: codes.invalid });
  await expect(missing).rejects.toEqual(await gitCatalog(formats, repository, absent).catch((error: unknown) => error));
  await put("b/task.yaml", metadata + "name: a\n");
  await put("b/task.txt", "duplicate");
  const broken = commit(root);
  const failed = await gitCatalog(formats, await gitRepository(root), broken).catch((error: unknown) => error);
  expect(failed).toMatchObject({ code: codes.invalid });
  await expect(taskSources(formats, repository, broken)).rejects.toEqual(failed);
});
