import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rm, symlink } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { filesystemCatalog, gitCatalog, gitRepository, parseOverlay, taskSources } from "@quasit/catalog";

import { commit } from "../../../test/git-fixture.js";

import { at, both, committed, settle, task, write, type Files } from "./both.js";
import { expectWritten, loaded, overlaid } from "./overlaid.js";
import { code, formats, metadata, note } from "./workspace.js";

const triggered = metadata + "triggers: [{ source: schedule, with: { cron: '* * * * *' } }]\n";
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

  it("adds a task into an existing namespace", async () => {
    const result = await expectWritten(at("support/a", task), {}, into("tasks/support/b", task));
    expect(keys(result)).toEqual(["support/a", "support/b"]);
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

  it("keeps a namespace's tasks when it deletes the namespace's own", async () => {
    const files = { ...at("ns", task), ...at("ns/z", task) };
    const result = await expectWritten(files, {}, into("tasks/ns", gone));
    expect(keys(result)).toEqual(["ns/z"]);
  });

  it("keeps a namespace's tasks, a cases/ namespace among them, when it deletes a missing task there", async () => {
    const files = { ...at("ns/cases/t", task), ...at("ns/u", task) };
    const result = await expectWritten(files, {}, { "tasks/ns/v/task.yaml": null });
    expect(keys(result)).toEqual(["ns/cases/t", "ns/u"]);
  });

  it("replaces a task with one below it", async () => {
    const result = await expectWritten(at("x", task), {}, { ...into("tasks/x", gone), ...into("tasks/x/y", task) });
    expect(keys(result)).toEqual(["x/y"]);
  });

  it("still refuses a directory it does not touch that holds nothing to load", async () => {
    const result = await expectWritten({ ...at("x", task), "y/README.md": "notes" }, {}, { "tasks/x/task.txt": other });
    expect(result).toEqual({ error: "QuasitError: tasks/y/task.yaml: Missing manifest" });
  });

  it("refuses a directory with nothing to load whose missing task file it deletes", async () => {
    const result = await expectWritten({ ...at("x", task), "y/README.md": "notes" }, {}, { "tasks/y/task.yaml": null });
    expect(result).toEqual({ error: "QuasitError: tasks/y/task.yaml: Missing manifest" });
  });

  it("refuses an empty directory in a working tree whose missing task file it deletes", async () => {
    const { root } = await committed(at("x", task));
    await mkdir(join(root, "tasks/e"));
    const catalog = filesystemCatalog(formats, root);
    const problem = join(await realpath(root), "tasks/e/task.yaml") + ": Missing manifest";
    await expect(catalog.snapshot()).rejects.toThrow(problem);
    await expect(catalog.overlaid(parseOverlay({ "tasks/e/task.yaml": null }, formats))).rejects.toThrow(problem);
  });

  it("keeps a namespace that holds a README when it deletes the namespace's last task", async () => {
    const files = { ...at("x", task), ...at("ns/z", task), "ns/README.md": "notes" };
    const result = await expectWritten(files, {}, into("tasks/ns/z", gone));
    expect(result).toEqual({ error: "QuasitError: tasks/ns/task.yaml: Missing manifest" });
  });

  it.each([
    ["task.txt", "tasks/x/task.txt: Missing implementation for plain"],
    ["task.yaml", "tasks/x/task.yaml: Missing manifest"],
  ])("fails as the same directory would when it deletes only %s", async (file, problem) => {
    const result = await expectWritten(at("x", task), {}, { ["tasks/x/" + file]: null });
    expect(result).toEqual({ error: "QuasitError: " + problem });
  });

  it("ignores the deletion of a file that does not exist", async () => {
    const overlay = { "tasks/x/task.note": null, "tasks/nowhere/task.yaml": null, "workflows/y/task.txt": null };
    const result = await expectWritten(at("x", task), {}, overlay);
    expect(keys(result)).toEqual(["x"]);
  });

  it("adds workflows/ to a workspace that has none", async () => {
    const result = await expectWritten(at("x", task), {}, into("workflows/flow", { ...task, "task.yaml": triggered }));
    expect(keys(result)).toEqual(["x", "flow"]);
    expect(loaded(result).tasks.get("flow")?.manifest.triggers).toHaveLength(1);
  });

  it("names a workflows/ root that only it creates as each reader names one that exists", async () => {
    const { root, repository, head } = await committed(at("x", task));
    const linked = root + "-link";
    await symlink(root, linked);
    onTestFinished(() => rm(linked));
    const overlay = parseOverlay({ "workflows/w/task.yaml": metadata }, formats);
    const missing = ": Missing implementation for plain";
    const real = join(await realpath(root), "workflows/w/task.txt") + missing;
    expect(real.startsWith(linked)).toBe(false);
    await expect(filesystemCatalog(formats, linked).overlaid(overlay)).rejects.toMatchObject({ message: real });
    const fromCommit = (await gitCatalog(formats, repository, head)).overlaid(overlay);
    await expect(fromCommit).rejects.toMatchObject({ message: head.slice(0, 12) + ":workflows/w/task.txt" + missing });
    await write(root, { "workflows/w/task.yaml": metadata });
    await expect(filesystemCatalog(formats, linked).snapshot()).rejects.toMatchObject({ message: real });
  });

  it("names each task's directory from the workspace root, whatever the task is named", async () => {
    const renamed = { ...task, "task.yaml": metadata + "name: elsewhere\n" };
    const outside = { "mounts.yaml": "tickets: { path: vendor/bundle }\n", ...at("vendor/bundle/a/get", task) };
    const overlay = { ...into("tasks/ns/y", renamed), ...into("workflows/flow", task) };
    const { disk, commit } = await overlaid(at("x", task), outside, overlay);
    const expected = {
      x: "tasks/x",
      elsewhere: "tasks/ns/y",
      flow: "workflows/flow",
      "tickets/a/get": "vendor/bundle/a/get",
    };
    expect(Object.fromEntries(loaded(disk).directories ?? [])).toEqual(expected);
    expect(Object.fromEntries(loaded(commit).directories ?? [])).toEqual(expected);
  });

  it("changes nothing when it is empty", async () => {
    const result = await expectWritten({ ...at("x", task), ...at("ns/y", task) }, at("workflows/z", task), {});
    expect(keys(result)).toEqual(["ns/y", "x", "z"]);
  });

  it("gives the same revision for the same files from the overlay and from the base", async () => {
    const files = { ...at("x", task), ...at("y", { "task.yaml": note, "task.note": code }) };
    const plain = await both(files);
    const { disk, commit } = await overlaid(
      at("seed", task),
      {},
      { ...into("tasks/x", task), ...into("tasks/y", { "task.yaml": note, "task.note": code }) },
    );
    for (const name of ["x", "y"]) {
      expect(loaded(disk).tasks.get(name)).toEqual(loaded(plain.disk).tasks.get(name));
      expect(loaded(commit).tasks.get(name)).toEqual(loaded(plain.disk).tasks.get(name));
    }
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

  it("keeps the tasks below it, but not its cases/ directory", async () => {
    const { disk, commit, head } = await overlaid({ ...leftovers, ...at("x/y", task) }, {}, into("tasks/x", gone));
    expect(keys(disk)).toEqual(["keep", "x/y"]);
    expect(commit).toEqual({ tasks: { ...loaded(disk), commit: head } });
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
    ["at a file it writes", "x/task.yaml", { "tasks/x/task.yaml": metadata }],
  ])("is refused %s, as the walk refuses any link", async (_, link, overlay) => {
    const { disk, commit: fromCommit } = await linked(link, overlay);
    expect(disk).toEqual({ error: "QuasitError: tasks: Symlink not allowed: tasks/" + link });
    expect(fromCommit).toEqual(disk);
  });
});

describe("every rule of an ordinary load, over the overlaid files", () => {
  const mounts = { "mounts.yaml": "tickets: { path: vendor/bundle }\n", ...at("vendor/bundle/get", task) };

  it.each([
    [
      "a name under both roots",
      at("x", task),
      {},
      into("workflows/x", task),
      "workflows: The name x is defined at both tasks/x and workflows/x",
    ],
    [
      "triggers under tasks/",
      at("x", task),
      {},
      { "tasks/x/task.yaml": triggered },
      "tasks/x/task.yaml: A task under tasks/ cannot declare triggers; triggers belong under workflows/",
    ],
    [
      "a task named inside a mounted namespace",
      at("x", task),
      mounts,
      into("tasks/y", { ...task, "task.yaml": metadata + "name: tickets/y\n" }),
      "tasks/y/task.yaml: The name tickets/y lies inside the namespace of the mount tickets",
    ],
    [
      "two implementations",
      at("x", task),
      {},
      { "tasks/x/task.note": code },
      "tasks/x/task.yaml: Found both task.txt and task.note",
    ],
    [
      "a missing implementation",
      at("x", task),
      {},
      { "tasks/y/task.yaml": metadata },
      "tasks/y/task.txt: Missing implementation for plain",
    ],
    [
      "a manifest that does not parse",
      at("x", task),
      {},
      { "tasks/x/task.yaml": "driver: [" },
      "tasks/x/task.yaml: Invalid YAML (BAD_INDENT) at line 1, column 10",
    ],
  ] as [string, Files, Files, Record<string, string | null>, string][])(
    "refuses %s",
    async (_, files, outside, overlay, problem) => {
      const result = await expectWritten(files, outside, overlay);
      expect(result).toEqual({ error: "QuasitError: " + problem });
    },
  );

  it.each([
    ["tasks/tickets/x/task.yaml", metadata],
    ["workflows/tickets/x/task.txt", code],
    ["tasks/tickets/x/task.yaml", null],
  ])("refuses %s in a mounted namespace", async (path, text) => {
    const { disk, commit } = await overlaid(at("x", task), mounts, { [path]: text });
    expect(disk).toEqual({ error: `QuasitError: ${path}: An overlay cannot change the mounted namespace tickets` });
    expect(commit).toEqual(disk);
  });

  it("still loads a mounted task from its mount", async () => {
    const result = await expectWritten(at("x", task), mounts, { "tasks/x/task.txt": other });
    expect(keys(result)).toEqual(["x", "tickets/get"]);
    expect(loaded(result).mounts).toEqual(["tickets"]);
    const plain = await both(at("x", task), mounts);
    expect(loaded(result).tasks.get("tickets/get")).toEqual(loaded(plain.disk).tasks.get("tickets/get"));
  });

  it("serves a mounted task's files as taskSources reads them", async () => {
    const {
      disk,
      commit: fromCommit,
      repository,
      head,
    } = await overlaid(at("x", task), mounts, {
      "tasks/x/task.txt": other,
    });
    const sources = (await taskSources(formats, repository, head)).get("tickets/get");
    expect(sources).toEqual([
      { name: "task.yaml", text: metadata },
      { name: "task.txt", text: code },
    ]);
    expect(loaded(disk).files.get("tickets/get")).toEqual(sources);
    expect(loaded(fromCommit).files.get("tickets/get")).toEqual(sources);
  });
});

/** Every file under `root`, by path, with a digest of its bytes. */
async function contents(root: string) {
  const found: Record<string, string> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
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
    ...into("workflows/w", task),
  };

  it("is untouched in a working tree", async () => {
    const { root } = await committed(files);
    const catalog = filesystemCatalog(formats, root);
    const before = { snapshot: await catalog.snapshot(), files: await contents(root) };
    expect([...(await catalog.overlaid(parseOverlay(overlay, formats))).tasks.keys()]).toEqual(["x", "z", "w"]);
    expect({ snapshot: await catalog.snapshot(), files: await contents(root) }).toEqual(before);
  });

  it("is untouched in a repository, which gains no object or ref", async () => {
    const { root, head, repository } = await committed(files);
    const catalog = await gitCatalog(formats, repository, "main");
    const before = { snapshot: await catalog.snapshot(), files: await contents(root) };
    expect([...(await catalog.overlaid(parseOverlay(overlay, formats))).tasks.keys()]).toEqual(["x", "z", "w"]);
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
