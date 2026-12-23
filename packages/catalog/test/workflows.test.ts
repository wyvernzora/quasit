import { mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { filesystemCatalog, gitCatalog, gitRepository, type WorkspaceSnapshot } from "@quasit/catalog";

import { commit, git } from "../../../test/git-fixture.js";

import { at, both, committed, task, type Files } from "./both.js";
import { formats, metadata } from "./workspace.js";

/** Whether the file system of the temporary directory finds a file under another case of its name. */
async function caseInsensitive() {
  const directory = await mkdtemp(join(tmpdir(), "quasit-case-"));
  try {
    await writeFile(join(directory, "probe"), "");
    return await stat(join(directory, "PROBE")).then(
      () => true,
      () => false,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const insensitive = await caseInsensitive();
const snapshot = (loaded: { tasks?: unknown }) => loaded.tasks as WorkspaceSnapshot;
const bind = (target: string) => metadata + `tools: [{ alias: t, target: ${target} }]\n`;

describe("workflows/ beside tasks/, from a working tree and from a commit alike", () => {
  it("names a task under either root by its path below that root, in one namespace", async () => {
    const own = at("triage/classify", { ...task, "task.yaml": bind("triage/review") });
    const flows = at("workflows/triage/review", { ...task, "task.yaml": bind("triage/classify") });
    const { disk, commit: committed, head } = await both(own, flows);
    expect(committed).toEqual({ tasks: { ...(disk.tasks as object), commit: head } });
    const { tasks } = snapshot(disk);
    expect([...tasks.keys()]).toEqual(["triage/classify", "triage/review"]);
    expect(tasks.get("triage/review")?.manifest.tools).toEqual([{ alias: "t", target: "triage/classify" }]);
    expect(tasks.get("triage/classify")?.manifest.tools).toEqual([{ alias: "t", target: "triage/review" }]);
    const plain = await both(at("triage/review", { ...task, "task.yaml": bind("triage/classify") }));
    expect(tasks.get("triage/review")).toEqual(snapshot(plain.disk).tasks.get("triage/review"));
  });

  it("loads as before without workflows/", async () => {
    const { disk, commit: committed, head } = await both(at("x", task));
    expect(committed).toEqual({ tasks: { ...(disk.tasks as object), commit: head } });
    expect([...snapshot(disk).tasks.keys()]).toEqual(["x"]);
  });

  it.each([
    ["a directory under both roots", at("triage/review", task), at("workflows/triage/review", task)],
    [
      "a renamed task under tasks/",
      at("x", { ...task, "task.yaml": metadata + "name: triage/review\n" }),
      at("workflows/triage/review", task),
    ],
  ])("fails for a name defined under both roots, naming both: %s", async (_, own, flows) => {
    const { disk, commit: committed } = await both(own, flows);
    const first = Object.keys(own)[0]?.split("/").slice(0, -1).join("/") ?? "";
    expect(disk).toEqual({
      error: `QuasitError: workflows: The name triage/review is defined at both tasks/${first} and workflows/triage/review`,
    });
    expect(committed).toEqual(disk);
  });

  it("fails without tasks/ as before, even with workflows/", async () => {
    const { disk, commit: committed } = await both({}, at("workflows/x", task));
    expect(disk).toEqual({ error: "QuasitError: tasks: No such directory: tasks" });
    expect(committed).toEqual(disk);
  });

  const mounts = (yaml: string, extra: Files = {}) => ({
    "mounts.yaml": yaml,
    ...at("vendor/bundle/get", task),
    ...at("workflows/triage/review", task),
    ...extra,
  });
  it.each([
    [
      "a namespace that is a directory of workflows/",
      mounts("triage: { path: vendor/bundle }\n"),
      "mounts.yaml: The namespace triage is a directory of workflows/ at /triage",
    ],
    [
      "a path inside workflows/",
      mounts("tickets: { path: workflows/triage }\n"),
      "mounts.yaml: A mount's path may not lie in workflows/ at /tickets/path",
    ],
    [
      "a workflow named inside a mounted namespace",
      mounts(
        "tickets: { path: vendor/bundle }\n",
        at("workflows/x", { ...task, "task.yaml": metadata + "name: tickets/x\n" }),
      ),
      "workflows/x/task.yaml: The name tickets/x lies inside the namespace of the mount tickets",
    ],
  ])("refuses %s", async (_, outside, problem) => {
    const { disk, commit: committed } = await both(at("own", task), outside);
    expect(disk).toEqual({ error: "QuasitError: " + problem });
    expect(committed).toEqual(disk);
  });
});

describe("triggers, from a working tree and from a commit alike", () => {
  const triggered = metadata + "triggers: [{ source: schedule, with: { cron: '* * * * *' } }]\n";

  it("fail the load under tasks/, naming the file and saying where they belong", async () => {
    const { disk, commit: committed } = await both(at("x", { ...task, "task.yaml": triggered }));
    expect(disk).toEqual({
      error:
        "QuasitError: tasks/x/task.yaml: A task under tasks/ cannot declare triggers; triggers belong under workflows/",
    });
    expect(committed).toEqual(disk);
  });

  it("load under workflows/, where a workflow may also declare none", async () => {
    const flows = { ...at("workflows/x", { ...task, "task.yaml": triggered }), ...at("workflows/y", task) };
    const { disk, commit: committed, head } = await both(at("own", task), flows);
    expect(committed).toEqual({ tasks: { ...(disk.tasks as object), commit: head } });
    const { tasks } = snapshot(disk);
    expect(tasks.get("x")?.manifest.triggers).toEqual([
      { source: "schedule", with: { cron: "* * * * *" }, overlap: false },
    ]);
    expect(tasks.get("y")?.manifest).not.toHaveProperty("triggers");
  });

  it("take an empty list under tasks/ as none", async () => {
    const {
      disk,
      commit: committed,
      head,
    } = await both(at("x", { ...task, "task.yaml": metadata + "triggers: []\n" }));
    expect(committed).toEqual({ tasks: { ...(disk.tasks as object), commit: head } });
    expect(snapshot(disk).tasks.get("x")?.manifest.triggers).toEqual([]);
  });
});

describe("a workflows/ that is not a directory fails as the same thing at tasks/ does", () => {
  /** The errors of both readers when `make` puts `name` at the root of a workspace whose other root is plain. */
  async function errors(name: "tasks" | "workflows", make: (path: string) => Promise<void>) {
    const { root } = await committed(name === "tasks" ? {} : at("own", task));
    await make(join(root, name));
    const head = commit(root);
    const real = await realpath(root);
    const disk = await filesystemCatalog(formats, root)
      .snapshot()
      .catch((error: unknown) => String(error));
    const fromCommit = await gitCatalog(formats, await gitRepository(root), head).catch((error: unknown) =>
      String(error),
    );
    const strip = (text: unknown) =>
      String(text)
        .replaceAll(real + "/", "")
        .replaceAll(root + "/", "")
        .replaceAll(head.slice(0, 12) + ":", "");
    return { disk: strip(disk), commit: strip(fromCommit) };
  }
  const file = (path: string) => writeFile(path, "x");
  async function link(path: string) {
    await mkdir(join(path, "../elsewhere"));
    await symlink("elsewhere", path);
  }

  const dangling = (path: string) => symlink("nowhere", path);

  it.each([
    ["a file", file],
    ["a symbolic link", link],
    ["a dangling symbolic link", dangling],
  ])("%s", async (_, make) => {
    const flows = await errors("workflows", make);
    expect(flows.disk).toMatch(/^QuasitError: workflows: /);
    expect(flows.commit).toMatch(/^QuasitError: workflows: /);
    const own = await errors("tasks", make);
    expect(flows).toEqual({
      disk: own.disk.replaceAll("tasks", "workflows"),
      commit: own.commit.replaceAll("tasks", "workflows"),
    });
  });

  it.runIf(insensitive)("is not found as Workflows/ on a file system that ignores case", async () => {
    const { disk, commit: committed, head } = await both(at("own", task), at("Workflows/x", task));
    expect(disk).toHaveProperty("tasks");
    expect([...snapshot(disk).tasks.keys()]).toEqual(["own"]);
    expect(committed).toEqual({ tasks: { ...(disk.tasks as object), commit: head } });
  });

  it("a submodule entry, from a commit", async () => {
    const { root, head } = await committed(at("own", task));
    git(root, "update-index", "--add", "--cacheinfo", "160000," + head + ",workflows");
    git(root, "commit", "-q", "-m", "Add a submodule");
    const at12 = git(root, "rev-parse", "HEAD").slice(0, 12);
    await expect(gitCatalog(formats, await gitRepository(root), "main")).rejects.toThrow(
      `${at12}:workflows: Submodule not allowed under workflows/: ${at12}:workflows`,
    );
  });
});
