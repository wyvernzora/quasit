import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { filesystemCatalog, gitCatalog, gitRepository, type WorkspaceSnapshot } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { at, both, committed, task, type Files } from "./both.js";
import { commit } from "./git-fixture.js";
import { formats, metadata } from "./workspace.js";

const mounts = (yaml: string) => ({ "mounts.yaml": yaml });
const bundle = (path: string, files: Files) => at(path, files);
const tickets = "tickets:\n  path: vendor/bundle\n";

describe("a mount, from a working tree and from a commit alike", () => {
  it("names its tasks under the namespace, with the revisions of the same files under tasks/", async () => {
    const outside = { ...mounts(tickets), ...bundle("vendor/bundle/get", task), ...bundle("vendor/bundle/a/b", task) };
    const { disk, commit: committed, head } = await both(at("own", task), outside);
    expect(committed).toEqual({ tasks: { ...(disk.tasks as object), commit: head } });
    const snapshot = disk.tasks as WorkspaceSnapshot;
    expect([...snapshot.tasks.keys()]).toEqual(["own", "tickets/a/b", "tickets/get"]);
    expect(snapshot.mounts).toEqual(["tickets"]);
    const { disk: plain } = await both({ ...at("tickets/get", task), ...at("tickets/a/b", task) });
    const own = (plain.tasks as WorkspaceSnapshot).tasks;
    expect(snapshot.tasks.get("tickets/get")).toEqual(own.get("tickets/get"));
    expect(snapshot.tasks.get("tickets/a/b")).toEqual(own.get("tickets/a/b"));
  });

  it("lets a workspace task bind a mounted task", async () => {
    const binding = metadata + "tools: [{ alias: get, target: tickets/get }]\n";
    const outside = { ...mounts(tickets), ...bundle("vendor/bundle/get", task) };
    const { disk, commit: committed } = await both(at("flow", { ...task, "task.yaml": binding }), outside);
    expect(committed).toHaveProperty("tasks");
    const flow = (disk.tasks as WorkspaceSnapshot).tasks.get("flow");
    expect(flow?.manifest.tools).toEqual([{ alias: "get", target: "tickets/get" }]);
  });

  it("mounts two paths that share only a prefix, beside a directory named like tasks/", async () => {
    const yaml = "tickets: { path: vendor/bundle }\nother: { path: vendor/bundle-2 }\nthird: { path: tasks-2 }\n";
    const outside = { ...mounts(yaml), ...bundle("vendor/bundle/get", task), ...bundle("vendor/bundle-2/get", task) };
    const { disk, commit: committed } = await both(at("own", task), { ...outside, ...bundle("tasks-2/get", task) });
    expect(committed).toHaveProperty("tasks");
    expect([...(disk.tasks as WorkspaceSnapshot).tasks.keys()]).toEqual([
      "own",
      "tickets/get",
      "other/get",
      "third/get",
    ]);
  });

  it("names no mounts without mounts.yaml, and none for an empty mapping", async () => {
    for (const outside of [{}, mounts("{}\n")]) {
      const { disk, commit: committed } = await both(at("own", task), outside);
      expect((disk.tasks as WorkspaceSnapshot).mounts).toEqual([]);
      expect((committed.tasks as WorkspaceSnapshot).mounts).toEqual([]);
    }
  });

  const bad = (yaml: string, problem: string, extra: Files = {}) =>
    [{ ...mounts(yaml), ...bundle("vendor/bundle/get", task), ...extra }, problem] as const;
  it.each([
    ["a list", ...bad("[]\n", "mounts.yaml: Expected an object at /")],
    ["an empty file", ...bad("", "mounts.yaml: Expected nonempty text in mounts.yaml")],
    ["a scalar mount", ...bad("tickets: x\n", "mounts.yaml: Expected an object at /tickets")],
    ["an unknown field", ...bad(tickets + "  mode: ro\n", "mounts.yaml: Unknown field /tickets/mode")],
    ["a missing path", ...bad("tickets: { grants: [] }\n", "mounts.yaml: Expected nonempty text at /tickets/path")],
    ["a numeric path", ...bad("tickets: { path: 5 }\n", "mounts.yaml: Expected nonempty text at /tickets/path")],
    [
      "grants that are text",
      ...bad(tickets + "  grants: kv/get\n", "mounts.yaml: Expected an array at /tickets/grants"),
    ],
    [
      "a numeric grant",
      ...bad(tickets + "  grants: [5]\n", "mounts.yaml: Expected nonempty text at /tickets/grants/0"),
    ],
    ["a bare wildcard grant", ...bad(tickets + "  grants: ['*']\n", "mounts.yaml: Invalid name at /tickets/grants/0")],
    [
      "a wildcard inside a grant",
      ...bad(tickets + "  grants: [a/*/b]\n", "mounts.yaml: Invalid name at /tickets/grants/0"),
    ],
    [
      "a duplicate namespace",
      ...bad(
        tickets + "tickets:\n  path: vendor/other\n",
        "mounts.yaml: Invalid YAML (DUPLICATE_KEY) at line 3, column 1",
      ),
    ],
    [
      "two mounts of one path",
      ...bad(
        tickets + "other:\n  path: vendor/bundle\n",
        "mounts.yaml: The paths of the mounts tickets and other overlap at /other/path",
      ),
    ],
    [
      "a mount inside another",
      ...bad(
        tickets + "other:\n  path: vendor/bundle/get\n",
        "mounts.yaml: The paths of the mounts tickets and other overlap at /other/path",
      ),
    ],
    [
      "a mount around another",
      ...bad(
        tickets + "other:\n  path: vendor\n",
        "mounts.yaml: The paths of the mounts tickets and other overlap at /other/path",
      ),
    ],
    [
      "a path that is tasks/",
      ...bad("tickets: { path: tasks }\n", "mounts.yaml: A mount's path may not lie in tasks/ at /tickets/path"),
    ],
    [
      "a path inside tasks/",
      ...bad("tickets: { path: tasks/own }\n", "mounts.yaml: A mount's path may not lie in tasks/ at /tickets/path"),
    ],
    ["a namespace with a slash", ...bad("a/b:\n  path: vendor/bundle\n", "mounts.yaml: Invalid name at /a/b")],
    ["a namespace with a space", ...bad("a b:\n  path: vendor/bundle\n", "mounts.yaml: Invalid name at /a b")],
    [
      "a namespace that is a directory of tasks/",
      ...bad("own:\n  path: vendor/bundle\n", "mounts.yaml: The namespace own is a directory of tasks/ at /own"),
    ],
    ["a path with ..", ...bad("tickets: { path: vendor/../tasks }\n", "mounts.yaml: Invalid name at /tickets/path")],
    ["an absolute path", ...bad("tickets: { path: /vendor/bundle }\n", "mounts.yaml: Invalid name at /tickets/path")],
    ["an empty component", ...bad("tickets: { path: vendor//bundle }\n", "mounts.yaml: Invalid name at /tickets/path")],
    [
      "a path that does not exist",
      ...bad("tickets: { path: vendor/none }\n", "mounts.yaml: No such directory: vendor/none"),
    ],
    [
      "a path below one that does not exist",
      ...bad("tickets: { path: none/x }\n", "mounts.yaml: No such directory: none/x"),
    ],
    ["a path that is a file", ...bad("tickets: { path: README.md }\n", "mounts.yaml: Expected a directory: README.md")],
    ["a path below a file", ...bad("tickets: { path: README.md/x }\n", "mounts.yaml: No such directory: README.md/x")],
    [
      "task files directly in the path",
      ...bad(
        tickets,
        "vendor/bundle: Place task files in a named directory under vendor/bundle",
        bundle("vendor/bundle", task),
      ),
    ],
    [
      "a bad directory name in the bundle",
      ...bad(tickets, "vendor/bundle: Invalid name at vendor/bundle/bad name", bundle("vendor/bundle/bad name", task)),
    ],
    [
      "a mounted name a workspace task already has",
      ...bad(
        tickets,
        "Duplicate task: tickets/get",
        at("tasks/x", { ...task, "task.yaml": metadata + "name: tickets/get\n" }),
      ),
    ],
  ])("fail alike: %s", async (_, outside, problem) => {
    const { disk, commit: committed } = await both(at("own", task), outside);
    expect(disk).toEqual({ error: "QuasitError: " + problem });
    expect(committed).toEqual(disk);
  });
});

describe("a mounts.yaml that is not a regular file", () => {
  /** A committed workspace whose mounts.yaml `make` creates, beside the bundle its text would mount. */
  async function made(make: (file: string) => Promise<void>) {
    const { root } = await committed(at("own", task), bundle("vendor/bundle/get", task));
    await make(join(root, "mounts.yaml"));
    return { root, head: commit(root), real: await realpath(root) };
  }
  const link = (file: string) => symlink("tickets: { path: vendor/bundle }", file);
  async function directory(file: string) {
    await mkdir(file);
    await writeFile(join(file, "tickets.yaml"), tickets);
  }
  const fromCommit = async ({ root, head }: { root: string; head: string }) =>
    gitCatalog(formats, await gitRepository(root), head);

  it("fails from a commit as a symbolic link or a directory", async () => {
    const linked = await made(link);
    const at = linked.head.slice(0, 12) + ":mounts.yaml";
    await expect(fromCommit(linked)).rejects.toMatchObject({
      code: codes.invalid,
      message: `${at}: Symlink not allowed: ${at}`,
    });
    const held = await made(directory);
    const there = held.head.slice(0, 12) + ":mounts.yaml";
    await expect(fromCommit(held)).rejects.toMatchObject({
      code: codes.invalid,
      message: `${there}: Expected a regular file: ${there}`,
    });
  });

  it("fails from a working tree as a symbolic link or a directory", async () => {
    const linked = await made(link);
    await expect(filesystemCatalog(formats, linked.root).snapshot()).rejects.toMatchObject({
      code: codes.invalid,
      message: expect.stringContaining(join(linked.root, "mounts.yaml") + ": ELOOP") as unknown,
    });
    const held = await made(directory);
    await expect(filesystemCatalog(formats, held.root).snapshot()).rejects.toMatchObject({
      code: codes.invalid,
      message: `${join(held.root, "mounts.yaml")}: Expected a stable regular file: ${join(held.real, "mounts.yaml")}`,
    });
  });
});

describe("a symbolic link on the way to a mount", () => {
  async function linked() {
    const { root } = await committed(at("own", task), { ...mounts("tickets: { path: vendor/link/get }\n") });
    await mkdir(join(root, "real/get"), { recursive: true });
    await mkdir(join(root, "vendor"));
    await symlink("../real", join(root, "vendor/link"));
    return root;
  }

  it("fails from a working tree", async () => {
    const root = await linked();
    await expect(filesystemCatalog(formats, root).snapshot()).rejects.toThrow(
      "Unexpected symlink or noncanonical path",
    );
  });

  it("fails from a commit", async () => {
    const root = await linked();
    const head = commit(root);
    await expect(gitCatalog(formats, await gitRepository(root), head)).rejects.toMatchObject({
      code: codes.invalid,
      message: `${head.slice(0, 12)}:mounts.yaml: Symlink not allowed: ${head.slice(0, 12)}:vendor/link`,
    });
  });
});
