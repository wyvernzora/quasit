import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, realpath, symlink } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { filesystemCatalog, gitCatalog, gitRepository, parseOverlay, taskSources } from "@quasit/catalog";

import { commit } from "../../../../test/git-fixture.js";
import { at, both, committed, settle, task, write } from "../support/both.js";
import { expectWritten, loaded, overlaid } from "../support/overlaid.js";
import { code, formats, metadata } from "../support/workspace.js";

const other = "export default () => ({ changed: true })";
const keys = (result: { tasks?: unknown }) => [...loaded(result).tasks.keys()];
/** The overlay entries that write `files` into `directory`, a path from the workspace root. */
const into = (directory: string, files: Record<string, string | null>) =>
  Object.fromEntries(Object.entries(files).map(([file, text]) => [directory + "/" + file, text]));
const gone = { "task.yaml": null, "task.txt": null };

describe("a load under an overlay, from a working tree and from a commit alike", () => {
  it("reads a replaced file from the overlay and serves it as the file the task was loaded from", async () => {
    const files = { ...at("x", task), ...at("y", task) };
    const result = await expectWritten(files, {}, { "tasks/x/task.txt": other });
    const plain = await both(files);
    const { tasks, files: read } = loaded(result);
    expect(tasks.get("x")?.artifact.payload).toEqual({ source: other });
    expect(tasks.get("x")?.revision).not.toBe(loaded(plain.disk).tasks.get("x")?.revision);
    expect(tasks.get("y")).toEqual(loaded(plain.disk).tasks.get("y"));
    expect(read.get("x")).toEqual([
      { name: "task.yaml", text: metadata },
      { name: "task.txt", text: other },
    ]);
  });

  it("adds a task into new namespaces", async () => {
    const result = await expectWritten(at("x", task), {}, into("tasks/fresh/deep/b", task));
    expect(keys(result)).toEqual(["fresh/deep/b", "x"]);
  });

  it("removes a task whose files it deletes, and a namespace left empty", async () => {
    const files = { ...at("x", task), ...at("y", task), ...at("ns/z", task) };
    const result = await expectWritten(files, {}, { ...into("tasks/y", gone), ...into("tasks/ns/z", gone) });
    expect(keys(result)).toEqual(["x"]);
  });

  it("names each task by its directory, however deep, and gives that directory from the workspace root", async () => {
    const outside = { "mounts.yaml": "tickets: { path: vendor/bundle }\n", ...at("vendor/bundle/a/get", task) };
    const overlay = into("tasks/ns/sub/y", task);
    const { disk, commit } = await overlaid(at("x", task), outside, overlay);
    const expected = {
      x: "tasks/x",
      "ns/sub/y": "tasks/ns/sub/y",
      "tickets/a/get": "vendor/bundle/a/get",
    };
    expect(Object.fromEntries(loaded(disk).directories)).toEqual(expected);
    expect(Object.fromEntries(loaded(commit).directories)).toEqual(expected);
  });

  it("changes nothing when it is empty, and reads nothing from a workflows/ directory", async () => {
    const result = await expectWritten({ ...at("x", task), ...at("ns/y", task) }, at("workflows/z", task), {});
    expect(keys(result)).toEqual(["ns/y", "x"]);
  });

  it("matches the files taskSources reads at a commit holding the changes", async () => {
    const overlay = { "tasks/x/task.txt": other, ...into("tasks/y", task) };
    const { disk } = await overlaid(at("x", task), {}, overlay);
    const { head, repository } = await committed({ "x/task.yaml": metadata, "x/task.txt": other, ...at("y", task) });
    expect(loaded(disk).files).toEqual(await taskSources(formats, repository, head));
  });
});

describe("a task's leftovers when an overlay deletes its files", () => {
  const leftovers = {
    ...at("x", task),
    "x/README.md": "notes",
    "x/cases/one.json": "{}",
    "x/cases/deep/two.json": "[]",
    ...at("x/cases/bad", { "task.yaml": "driver: [" }),
    ...at("keep", task),
  };

  it("drops its cases/ directory and other files without an error", async () => {
    const { disk, commit, head } = await overlaid(leftovers, {}, into("tasks/x", gone));
    expect(keys(disk)).toEqual(["keep"]);
    expect(commit).toEqual({ tasks: { ...loaded(disk), commit: head } });
    const plain = await both(at("keep", task));
    expect(loaded(disk).tasks).toEqual(loaded(plain.disk).tasks);
  });

  it("refuses a file in the way of a directory the overlay writes", async () => {
    const { disk, commit } = await overlaid({ ...at("x", task), "x/notes": "text" }, {}, into("tasks/x/notes", task));
    expect(disk).toEqual({ error: "QuasitError: tasks: Expected a directory: tasks/x/notes" });
    expect(commit).toEqual(disk);
  });
});

describe("a symbolic link where an overlay writes", () => {
  /** Both readers' loads under `overlay` of a workspace with a link to a directory at `link` under tasks/. */
  async function linked(link: string, overlay: Record<string, string | null>) {
    const { root } = await committed({ ...at("keep", task), "x/task.txt": code });
    const path = join(root, "tasks", link);
    await mkdir(join(root, "elsewhere"));
    await symlink(relative(dirname(path), join(root, "elsewhere")), path);
    const head = commit(root);
    const real = await realpath(root);
    const parsed = parseOverlay(overlay, formats);
    const disk = await settle(() => filesystemCatalog(formats, root).overlaid(parsed), [real + "/", root + "/"]);
    const repository = await gitRepository(root);
    const fromCommit = await settle(
      async () => (await gitCatalog(formats, repository, head)).overlaid(parsed),
      [head.slice(0, 12) + ":"],
    );
    return { disk, commit: fromCommit };
  }

  it.each([
    ["inside a task it deletes", "x/link", into("tasks/x", gone)],
    ["on the path to a file it writes", "y", into("tasks/y/z", task)],
  ])("is refused %s, as the walk refuses any link", async (_, link, overlay) => {
    const { disk, commit: fromCommit } = await linked(link, overlay);
    expect(disk).toEqual({ error: "QuasitError: tasks: Symlink not allowed: tasks/" + link });
    expect(fromCommit).toEqual(disk);
  });
});

describe("every rule of an ordinary load, over the overlaid files", () => {
  const mounts = { "mounts.yaml": "tickets: { path: vendor/bundle }\n", ...at("vendor/bundle/get", task) };

  it("refuses a manifest that does not parse", async () => {
    const result = await expectWritten(at("x", task), {}, { "tasks/x/task.yaml": "driver: [" });
    expect(result).toEqual({
      error: "QuasitError: tasks/x/task.yaml: Invalid YAML (BAD_INDENT) at line 1, column 10",
    });
  });

  it("refuses tasks/tickets/x/task.yaml in a mounted namespace", async () => {
    const { disk, commit } = await overlaid(at("x", task), mounts, { "tasks/tickets/x/task.yaml": metadata });
    expect(disk).toEqual({
      error: "QuasitError: tasks/tickets/x/task.yaml: An overlay cannot change the mounted namespace tickets",
    });
    expect(commit).toEqual(disk);
  });

  it("still loads a mounted task from its mount", async () => {
    const result = await expectWritten(at("x", task), mounts, { "tasks/x/task.txt": other });
    expect(keys(result)).toEqual(["x", "tickets/get"]);
    expect(loaded(result).mounts).toEqual(["tickets"]);
    const plain = await both(at("x", task), mounts);
    expect(loaded(result).tasks.get("tickets/get")).toEqual(loaded(plain.disk).tasks.get("tickets/get"));
  });
});

/** Every file under `root`, by path, with a digest of its bytes. */
async function contents(root: string) {
  const found: Record<string, string> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const path = join(entry.parentPath, entry.name);
    found[path] = createHash("sha256")
      .update(await readFile(path))
      .digest("hex");
  }
  return found;
}

describe("the base of an overlaid load", () => {
  const files = { ...at("x", task), ...at("y", task), "y/cases/one.json": "{}" };
  const overlay = {
    "tasks/x/task.txt": other,
    ...into("tasks/y", gone),
    ...into("tasks/z", task),
  };

  it("is untouched in a working tree", async () => {
    const { root } = await committed(files);
    const catalog = filesystemCatalog(formats, root);
    const before = { snapshot: await catalog.snapshot(), files: await contents(root) };
    expect([...(await catalog.overlaid(parseOverlay(overlay, formats))).tasks.keys()]).toEqual(["x", "z"]);
    expect({ snapshot: await catalog.snapshot(), files: await contents(root) }).toEqual(before);
  });

  it("is untouched in a repository, which gains no object or ref", async () => {
    const { root, head, repository } = await committed(files);
    const catalog = await gitCatalog(formats, repository, "main");
    const before = { snapshot: await catalog.snapshot(), files: await contents(root) };
    expect([...(await catalog.overlaid(parseOverlay(overlay, formats))).tasks.keys()]).toEqual(["x", "z"]);
    expect({ snapshot: await catalog.snapshot(), files: await contents(root) }).toEqual(before);
    expect(before.snapshot.commit).toBe(head);
  });

  it("is the commit the catalog loaded, even after its ref moves", async () => {
    const { root, head, repository } = await committed(at("x", task));
    const catalog = await gitCatalog(formats, repository, "main");
    await write(root, at("tasks/moved", task));
    expect(commit(root)).not.toBe(head);
    const result = await catalog.overlaid(parseOverlay(into("tasks/y", task), formats));
    expect(result.commit).toBe(head);
    expect([...result.tasks.keys()]).toEqual(["x", "y"]);
  });

  it("does not reach an ordinary snapshot taken while it loads, from either reader", async () => {
    const { root, repository } = await committed(files);
    for (const catalog of [filesystemCatalog(formats, root), await gitCatalog(formats, repository, "main")]) {
      const before = await catalog.snapshot();
      const [, during] = await Promise.all([catalog.overlaid(parseOverlay(overlay, formats)), catalog.snapshot()]);
      expect(during).toEqual(before);
    }
  });
});
