import { mkdir, realpath, rm, symlink } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { filesystemCatalog, GitError, overlaidCommit, parseOverlay, type OverlaidOptions } from "@quasit/catalog";

import { commit as commitAll, git } from "../../../../test/git-fixture.js";
import { at, committed, settle, task, type Files } from "../support/both.js";
import { loaded } from "../support/overlaid.js";
import { code, formats, metadata } from "../support/workspace.js";

const listing: OverlaidOptions = { unloaded: true };
const broken = "driver: [";
const unparsed = "Invalid YAML (BAD_INDENT) at line 1, column 10";

type Base = Awaited<ReturnType<typeof committed>>;

/** Both readers' loads of `base` under `overlay`, each reader's own prefix taken out. */
async function loads({ root, repository }: Base, overlay: object, options: OverlaidOptions | undefined) {
  const parsed = parseOverlay(overlay, formats);
  const head = await repository.resolve("HEAD");
  const strip = [(await realpath(root)) + "/", root + "/", head.slice(0, 12) + ":"];
  const disk = await settle(() => filesystemCatalog(formats, root).overlaid(parsed, options), strip);
  const commit = await settle(() => overlaidCommit(formats, repository, head, { overlay: parsed, options }), strip);
  return { disk, commit, strip };
}

/** What both readers list for `files` under `overlay`: the tasks that load, and each directory that does not. */
async function listed(files: Files, outside: Files = {}, overlay: object = {}) {
  const { disk, commit, strip } = await loads(await committed(files, outside), overlay, listing);
  const [fromDisk, fromCommit] = [disk, commit].map(result => {
    expect(result).not.toHaveProperty("error");
    const { tasks, unloaded = [], directories } = loaded(result);
    const plain = (text: string) => strip.reduce((kept, prefix) => kept.replaceAll(prefix, ""), text);
    return {
      tasks: [...tasks.keys()].sort(),
      placed: [...directories.keys()].sort(),
      unloaded: unloaded.map(({ path, message }) => ({ path, message: plain(message) })),
    };
  });
  expect(fromCommit).toEqual(fromDisk);
  expect(fromDisk?.placed).toEqual(fromDisk?.tasks);
  return { tasks: fromDisk?.tasks, unloaded: fromDisk?.unloaded };
}

const mounts = { "mounts.yaml": "tickets: { path: vendor/bundle }\n", ...at("vendor/bundle/get", task) };

describe("a load that names the directories whose task does not load", () => {
  it.each<[string, Files, string]>([
    ["a manifest that does not parse", { "task.yaml": broken, "task.txt": code }, "task.yaml: " + unparsed],
    ["a missing manifest", { "task.txt": code }, "task.yaml: Missing manifest"],
    ["a missing implementation", { "task.yaml": metadata }, "task.txt: Missing implementation for plain"],
    ["two implementations", { ...task, "task.note": code }, "task.yaml: Found both task.txt and task.note"],
    [
      "a name inside a mount's namespace",
      { ...task, "task.yaml": metadata + "name: tickets/y\n" },
      "task.yaml: The name tickets/y lies inside the namespace of the mount tickets",
    ],
  ])("names one with %s, with the message any other load rejects with", async (_, files, problem) => {
    const all = { ...at("a", task), ...at("ns/b", files), ...at("ns/c", task) };
    const message = "tasks/ns/b/" + problem;
    expect(await listed(all, mounts)).toEqual({
      tasks: ["a", "ns/c", "tickets/get"],
      unloaded: [{ path: "tasks/ns/b", message }],
    });
    const { disk, commit } = await loads(await committed(all, mounts), {}, undefined);
    expect(disk).toEqual({ error: "QuasitError: " + message });
    expect(commit).toEqual(disk);
  });

  it("names every one, sorted by path, and none when all load", async () => {
    const alone = { "task.yaml": metadata };
    const files = { ...at("a", alone), ...at("a/b", alone), ...at("a-b", alone), ...at("c", task) };
    const { tasks, unloaded } = await listed(files);
    expect(tasks).toEqual(["c"]);
    // The walk reads a/b before a-b, and `-` sorts before `/`.
    expect(unloaded?.map(({ path }) => path)).toEqual(["tasks/a", "tasks/a-b", "tasks/a/b"]);
    expect(await listed(at("c", task))).toEqual({ tasks: ["c"], unloaded: [] });
  });

  it("reads the files as the overlay leaves them", async () => {
    const files = { ...at("x", task), ...at("y", { ...task, "task.yaml": broken }) };
    const overlay = { "tasks/x/task.yaml": broken, "tasks/y/task.yaml": metadata, "tasks/z/task.yaml": metadata };
    expect(await listed(files, {}, overlay)).toEqual({
      tasks: ["y"],
      unloaded: [
        { path: "tasks/x", message: "tasks/x/task.yaml: " + unparsed },
        { path: "tasks/z", message: "tasks/z/task.txt: Missing implementation for plain" },
      ],
    });
  });

  it("counts the name of a directory that does not load in no check on the others", async () => {
    const files = { ...at("a", task), ...at("b", { "task.yaml": metadata + "name: a\n" }) };
    const { tasks, unloaded } = await listed(files);
    expect([tasks, unloaded?.map(({ path }) => path)]).toEqual([["a"], ["tasks/b"]]);
  });

  it("accepts a case the overlay writes beside a task that does not load", async () => {
    const overlay = { "tasks/x/task.yaml": broken, "tasks/x/cases/one.json": '{ "input": {} }' };
    const { unloaded } = await listed({ ...at("x", task), ...at("y", task) }, {}, overlay);
    expect(unloaded?.map(({ path }) => path)).toEqual(["tasks/x"]);
  });

  it("names none in a load that does not ask, which has no such member", async () => {
    const { disk, commit } = await loads(await committed(at("x", task)), {}, undefined);
    expect([disk, commit].map(result => "unloaded" in loaded(result))).toEqual([false, false]);
  });
});

/** Beside every failure below lies a directory that does not load, which must not turn the refusal into a listing. */
const beside = at("broken", { "task.yaml": broken });

describe("a failure that is not one directory's own still refuses the whole load", () => {
  it.each<[string, Files, Files, object, string]>([
    ["mounts.yaml unreadable", at("x", task), { "mounts.yaml": "[" }, {}, "mounts.yaml: "],
    [
      "a task of a mount that does not load",
      at("x", task),
      { ...mounts, "vendor/bundle/get/task.yaml": broken },
      {},
      "vendor/bundle/get/task.yaml: " + unparsed,
    ],
    [
      "two tasks of one name",
      { ...at("x", task), ...at("y", { ...task, "task.yaml": metadata + "name: x\n" }) },
      {},
      {},
      "Duplicate task: x",
    ],
    [
      "an overlay in a mounted namespace",
      at("x", task),
      mounts,
      { "tasks/tickets/x/task.txt": code },
      "tasks/tickets/x/task.txt: An overlay cannot change the mounted namespace tickets",
    ],
    [
      "a stray case",
      at("x", task),
      {},
      { "tasks/ns/cases/one.json": '{ "input": {} }' },
      "tasks/ns/cases/one.json: A case must lie beside a task's files",
    ],
  ])("%s", async (_, files, outside, overlay, problem) => {
    const { disk, commit } = await loads(await committed({ ...files, ...beside }, outside), overlay, listing);
    expect(disk.error).toContain("QuasitError: " + problem);
    expect(commit).toEqual(disk);
  });

  it("a symbolic link the walk meets", async () => {
    const base = await committed({ ...at("x", task), ...beside });
    await symlink("x", join(base.root, "tasks/link"));
    commitAll(base.root);
    const { disk, commit } = await loads(base, {}, listing);
    expect(disk).toEqual({ error: "QuasitError: tasks: Symlink not allowed: tasks/link" });
    expect(commit).toEqual(disk);
  });

  it("no tasks directory", async () => {
    const { root } = await committed(beside);
    await rm(join(root, "tasks"), { recursive: true });
    await mkdir(join(root, "other"));
    const load = filesystemCatalog(formats, root).overlaid(parseOverlay({}, formats), listing);
    await expect(load).rejects.toThrow("No such directory: ");
  });

  it("git failing, as for the missing object of one task's file", async () => {
    const { root, repository, head } = await committed({ ...at("x", task), ...beside });
    const blob = git(root, "rev-parse", "HEAD:tasks/x/task.yaml").trim();
    await rm(join(root, ".git/objects", blob.slice(0, 2), blob.slice(2)));
    const load = overlaidCommit(formats, repository, head, { overlay: parseOverlay({}, formats), options: listing });
    await expect(load).rejects.toBeInstanceOf(GitError);
  });
});
