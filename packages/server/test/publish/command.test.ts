import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { chmod, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { checkCommand, publishCommand, publishUsage, testCommand } from "@quasit/client";
import { openServer } from "@quasit/server";

import { commit, feed, git, init, scratch } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { captured } from "../support/case-workspace.js";
import { manifest } from "../support/pull-workspace.js";
import { checked, described, publishServer } from "../support/publish-workspace.js";
import { echoing, serveAt } from "../support/ref-workspace.js";
import { fakeInference, put } from "../support/server-workspace.js";

// Each publish replays cases and checks the draft's types in workers, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

// A spy on fetch that outlived its test would wrap the next test's.
afterEach(() => {
  vi.restoreAllMocks();
});

/** `checked` with a task `spare`, which a publish can delete without breaking the failure task or a workflow. */
const files = {
  ...checked,
  "tasks/spare/task.yaml": manifest(),
  "tasks/spare/task.ts": "export default () => ({});\n",
};

/** A clone of `root` at `<scratch>/checkout`, which holds the commits of `root` when it is made. */
async function clone(root: string) {
  const parent = await scratch();
  git(parent, "clone", "-q", root, "checkout");
  return join(parent, "checkout");
}

/**
 * A publishing server with `--overlays` over `files` and `extra`, a clone of its repository and the arguments that name
 * both.
 */
async function publishing(extra: Record<string, string> = {}) {
  const p = await publishServer({ ...files, ...extra }, { overlays: true });
  const checkout = await clone(p.root);
  const args = ["--server", `http://127.0.0.1:${String(p.port)}`, "--workspace", checkout];
  return { ...p, checkout, args };
}

const drafts = async (port: number) => (await call(port, "GET", "/drafts")).json;
const none = { drafts: [] };

/** What the replay of a workspace without a case prints, as `test` prints it. */
const noCase = "No case was found under tasks/";

/** The hint a publish prints on stderr after it went through. */
const hint = (to: string) =>
  `The server's repository now holds ${to.slice(0, 12)}: fetch it and move the checkout onto it before its next check, run, test or publish`;

/** The file of a case of `echo` that expects it to say `from`. */
const echoCase = (name: string, from: string) => ({
  [`tasks/echo/cases/${name}.json`]: JSON.stringify({ expect: { from } }),
});

test("a publish of a changed, an added and a deleted task file adds one commit with them and the message", async () => {
  const p = await publishing(echoCase("changed", "second"));
  await put(p.checkout, { ...echoing("second"), "tasks/added/task.yaml": manifest() });
  await put(p.checkout, { "tasks/added/task.ts": "export default () => ({});\n" });
  await rm(join(p.checkout, "tasks/spare"), { recursive: true });
  const got = await captured(publishCommand, [...p.args, "--message", "Say second\n\nWith a body."]);
  const to = p.branch();
  expect(got).toEqual({
    status: 0,
    log: ["ok echo changed", JSON.stringify({ commit: to, previous: p.head, draft: "checkout" }, null, 2)],
    error: [hint(to)],
  });
  expect(git(p.root, "rev-list", "--count", `${p.head}..${to}`)).toBe("1");
  expect(described(p.root, to)).toMatchObject({ parents: p.head, message: "Say second\n\nWith a body." });
  expect(git(p.root, "diff", "--name-status", "--no-renames", p.head, to).split("\n")).toEqual([
    "A\ttasks/added/task.ts",
    "A\ttasks/added/task.yaml",
    "M\ttasks/echo/task.ts",
    "D\ttasks/spare/task.ts",
    "D\ttasks/spare/task.yaml",
  ]);
  expect((await call(p.port, "GET", "/commit")).json).toMatchObject({ commit: to });
  expect(await drafts(p.port)).toEqual(none);
});

/** The refusal of a publish whose changes under `tasks/` a draft cannot carry, naming `paths`. */
const unsent = (paths: string[], more = "") =>
  `A draft cannot carry these changes under tasks/: ${paths.map(path => JSON.stringify(path)).join(", ")}${more}. Such changes reach the server only as a commit in its repository that a pull deploys`;

/** A case of `spare`, which the server's commit holds, so that deleting the task deletes a case too. */
const spareCase = { "tasks/spare/cases/one.json": "{}" };

test("a publish carries an edited, an added and a deleted case, and a clone of its commit replays them", async () => {
  const p = await publishing({ ...echoCase("changed", "first"), ...spareCase });
  await put(p.checkout, { ...echoing("second"), ...echoCase("changed", "second"), ...echoCase("added", "second") });
  await rm(join(p.checkout, "tasks/spare"), { recursive: true });
  const got = await captured(publishCommand, [...p.args, "--message", "Say second"]);
  const to = p.branch();
  expect(got).toMatchObject({ status: 0, log: ["ok echo added", "ok echo changed", expect.any(String) as string] });
  expect(git(p.root, "diff", "--name-status", "--no-renames", p.head, to).split("\n")).toEqual([
    "A\ttasks/echo/cases/added.json",
    "M\ttasks/echo/cases/changed.json",
    "M\ttasks/echo/task.ts",
    "D\ttasks/spare/cases/one.json",
    "D\ttasks/spare/task.ts",
    "D\ttasks/spare/task.yaml",
  ]);
  // The client reads the cases as the server published them, from a fresh clone of the new commit.
  const fresh = await clone(p.root);
  const replayed = await captured(testCommand, ["--server", p.args[1] ?? "", "--workspace", fresh]);
  expect(replayed).toEqual({ status: 0, log: ["ok echo added", "ok echo changed"], error: [] });
});

test("a case of the checkout that is no case fails its own replay alone and stops the publish", async () => {
  const p = await publishing(echoCase("changed", "first"));
  await put(p.checkout, { "tasks/echo/cases/bad.json": "[]" });
  const got = await captured(publishCommand, [...p.args, "--message", "x"]);
  expect(got).toMatchObject({ status: 1, error: ["A saved case failed, so nothing was published"] });
  expect(got.log.filter(line => !line.startsWith(" "))).toEqual(["FAIL echo bad", "ok echo changed"]);
  expect([await drafts(p.port), p.branch()]).toEqual([none, p.head]);
});

test("a case of the checkout that is not UTF-8 fails the publish, naming it, before anything is sent", async () => {
  const p = await publishing(echoCase("changed", "first"));
  await put(p.checkout, echoing("second"));
  const path = join(p.checkout, "tasks/echo/cases/bad.json");
  await writeFile(path, Buffer.from([0x7b, 0xff, 0x7d]));
  const line = `The checkout's file ${JSON.stringify(await realpath(path))} could not be read as UTF-8 text`;
  expect(await captured(publishCommand, [...p.args, "--message", "x"])).toEqual({ status: 1, log: [], error: [line] });
  expect([await drafts(p.port), p.branch()]).toEqual([none, p.head]);
});

test.each([
  [
    "a mode change alone",
    async (root: string) => chmod(join(root, "tasks/spare/task.ts"), 0o755),
    ["tasks/spare/task.ts"],
  ],
  [
    "an added symbolic link",
    async (root: string) => {
      await mkdir(join(root, "tasks/linked"));
      await writeFile(join(root, "tasks/linked/task.yaml"), manifest());
      await symlink("../spare/task.ts", join(root, "tasks/linked/task.ts"));
    },
    ["tasks/linked/task.ts"],
  ],
  [
    "a symbolic link committed since",
    async (root: string) => {
      await mkdir(join(root, "tasks/linked"));
      await writeFile(join(root, "tasks/linked/task.yaml"), manifest());
      await symlink("../spare/task.ts", join(root, "tasks/linked/task.ts"));
      commit(root);
    },
    ["tasks/linked/task.ts"],
  ],
] as const)("%s is refused, naming it, before any draft is sent", async (_, change, paths) => {
  const p = await publishing({ ...echoCase("changed", "second"), ...spareCase });
  await change(p.checkout);
  expect(await captured(publishCommand, [...p.args, "--message", "x"])).toEqual({
    status: 1,
    log: [],
    error: [unsent([...paths])],
  });
  expect([await drafts(p.port), p.branch()]).toEqual([none, p.head]);
});

test("a mode change beside an edit is refused rather than dropped, and the paths are sorted", async () => {
  const p = await publishing();
  await put(p.checkout, echoing("second"));
  await chmod(join(p.checkout, "tasks/spare/task.ts"), 0o755);
  // Untracked, so git names it after the tracked change, and sorted, it comes first.
  await put(p.checkout, { "tasks/echo/README.md": "Echo.\n" });
  expect(await captured(publishCommand, [...p.args, "--message", "x"])).toEqual({
    status: 1,
    log: [],
    error: [unsent(["tasks/echo/README.md", "tasks/spare/task.ts"])],
  });
  expect(await drafts(p.port)).toEqual(none);
});

test("the refusal names ten paths, sorted, and counts the rest", async () => {
  const p = await publishing();
  await put(p.checkout, echoing("second"));
  await mkdir(join(p.checkout, "tasks/echo/notes"));
  for (let index = 11; index >= 0; index--)
    await writeFile(join(p.checkout, `tasks/echo/notes/c${String(index).padStart(2, "0")}.md`), "Notes.\n");
  const paths = Array.from({ length: 10 }, (_, index) => `tasks/echo/notes/c${String(index).padStart(2, "0")}.md`);
  expect((await captured(publishCommand, [...p.args, "--message", "x"])).error).toEqual([
    unsent(paths, ", and 2 more"),
  ]);
});

test("the replay reads a committed case as the server's git does, without replacement objects", async () => {
  const p = await publishing(echoCase("old", "first"));
  await put(p.checkout, echoing("second"));
  // A local replacement makes git show the case as one that passes, while the commit holds one that fails.
  const replaced = feed(p.checkout, JSON.stringify({ expect: { from: "second" } }), "hash-object", "-w", "--stdin");
  git(p.checkout, "replace", git(p.checkout, "rev-parse", "HEAD:tasks/echo/cases/old.json"), replaced);
  const got = await captured(publishCommand, [...p.args, "--message", "x"]);
  expect(got).toMatchObject({ status: 1, error: ["A saved case failed, so nothing was published"] });
  expect(got.log[0]).toBe("FAIL echo old");
  expect([await drafts(p.port), p.branch()]).toEqual([none, p.head]);
});

test("a committed case that is not UTF-8 fails its replay, naming it, and the publish", async () => {
  // A byte that is not UTF-8 in the input, and the replacement character a lenient decoding would read it as.
  const text = Buffer.concat([
    Buffer.from('{"input":{"n":"'),
    Buffer.of(0xff),
    Buffer.from('"},"expect":{"n":"\ufffd","from":"second"}}'),
  ]);
  const p = await publishServer(files, { overlays: true }, root => {
    mkdirSync(join(root, "tasks/echo/cases"));
    writeFileSync(join(root, "tasks/echo/cases/bad.json"), text);
    commit(root);
  });
  const checkout = await clone(p.root);
  const head = p.branch();
  await put(checkout, echoing("second"));
  const args = ["--server", `http://127.0.0.1:${String(p.port)}`, "--workspace", checkout];
  const got = await captured(publishCommand, [...args, "--message", "x"]);
  expect(got).toEqual({
    status: 1,
    log: [
      "FAIL echo bad",
      `  The file "tasks/echo/cases/bad.json" of the commit ${head.slice(0, 12)} could not be read as UTF-8 text`,
    ],
    error: ["A saved case failed, so nothing was published"],
  });
  expect([await drafts(p.port), p.branch()]).toEqual([none, head]);
});

/** A task's files at `directory`, which always fails its cases, so replaying one of them fails the publish. */
const failing = (directory: string) => ({
  [directory + "/task.yaml"]: manifest(),
  [directory + "/task.ts"]: "export default () => ({ fails: true });\n",
  [directory + "/cases/one.json"]: "{}",
});

test.each([
  // The walk skips a task's cases/, so the catalog never loads a task inside it.
  ["a task inside another task's cases/", failing("tasks/echo/cases/inner")],
  // A namespace's cases/ is walked like any directory, and a file directly in it belongs to no task.
  [
    "no task",
    {
      "tasks/ns/cases/t/task.yaml": manifest(),
      "tasks/ns/cases/t/task.ts": "export default () => ({});\n",
      "tasks/ns/cases/one.json": "{}",
    },
  ],
])("the replay skips a committed case beside %s, which the server does not have", async (_, extra) => {
  const p = await publishing({ ...echoCase("old", "second"), ...extra });
  await put(p.checkout, echoing("second"));
  const got = await captured(publishCommand, [...p.args, "--message", "x"]);
  expect(got).toMatchObject({ status: 0, log: ["ok echo old", expect.any(String) as string] });
});

test("a draft task.yaml that names another task fails the replay of its directory's cases", async () => {
  const p = await publishing(echoCase("old", "first"));
  await put(p.checkout, { "tasks/echo/task.yaml": echoing("first")["tasks/echo/task.yaml"] + "name: elsewhere\n" });
  const got = await captured(publishCommand, [...p.args, "--message", "x"]);
  const directory = join(await realpath(p.checkout), "tasks/echo");
  expect(got).toEqual({
    status: 1,
    log: ["FAIL echo old", `  The task.yaml in ${directory} names another task than "echo"`],
    error: ["A saved case failed, so nothing was published"],
  });
  expect([await drafts(p.port), p.branch()]).toEqual([none, p.head]);
});

test("a saved case that fails stops the publish before any draft is sent", async () => {
  const p = await publishing(echoCase("old", "first"));
  await put(p.checkout, echoing("second"));
  const got = await captured(publishCommand, [...p.args, "--message", "Say second"]);
  expect(got).toMatchObject({ status: 1, error: ["A saved case failed, so nothing was published"] });
  expect(got.log[0]).toBe("FAIL echo old");
  expect(got.log[1]).toMatch(/^ {2}The run \S+ gave another output$/);
  expect(await drafts(p.port)).toEqual(none);
  expect(p.branch()).toBe(p.head);
});

test("a checkout that does not differ from the server's commit has nothing to publish", async () => {
  const p = await publishing();
  const line = `The checkout does not differ from the server's commit ${p.head.slice(0, 12)}, so there is nothing to publish`;
  expect(await captured(publishCommand, [...p.args, "--message", "x"])).toEqual({ status: 1, log: [], error: [line] });
  expect(await drafts(p.port)).toEqual(none);
});

test("a server that reads a working tree names no commit to publish to", async () => {
  const p = await publishing();
  const { port } = await serveAt(p.checkout);
  await put(p.checkout, echoing("second"));
  const args = ["--server", `http://127.0.0.1:${String(port)}`, "--workspace", p.checkout, "--message", "x"];
  const line = "The server reads a working tree and names no commit, so there is nothing to publish to";
  expect(await captured(publishCommand, args)).toEqual({ status: 1, log: [], error: [line] });
});

test("a checkout that fetched the server's commit without moving onto it cannot undo what the commit added", async () => {
  const p = await publishing();
  await put(p.checkout, echoing("second"));
  // Another publish adds a task, which the checkout has never seen.
  const added = { "tasks/new/task.yaml": manifest(), "tasks/new/task.ts": "export default () => ({});\n" };
  expect((await p.publish("other", await p.draft("other", added))).status).toBe(200);
  const newer = p.branch();
  git(p.checkout, "fetch", "-q", p.root, "main");
  const line = `The checkout's HEAD does not descend from the server's commit ${newer.slice(0, 12)}: fetch it, rebase or merge the checkout onto it, then try again`;
  expect(await captured(publishCommand, [...p.args, "--message", "x"])).toEqual({ status: 1, log: [], error: [line] });
  expect([await drafts(p.port), p.branch()]).toEqual([none, newer]);
  git(p.checkout, "merge", "-q", "--ff-only", "FETCH_HEAD");
  expect((await captured(publishCommand, [...p.args, "--message", "x"])).status).toBe(0);
  expect(git(p.root, "log", "-1", "--format=%P", p.branch())).toBe(newer);
  expect(git(p.root, "ls-tree", "-r", "--name-only", p.branch(), "tasks/new")).toBe(
    "tasks/new/task.ts\ntasks/new/task.yaml",
  );
});

test("a detached HEAD that descends from the server's commit publishes", async () => {
  const p = await publishing();
  git(p.checkout, "checkout", "-q", "--detach");
  await put(p.checkout, echoing("second"));
  const got = await captured(publishCommand, [...p.args, "--message", "x"]);
  expect(got).toMatchObject({ status: 0, error: [hint(p.branch())] });
  expect(git(p.root, "rev-list", "--count", `${p.head}..${p.branch()}`)).toBe("1");
});

test("a workspace that is not the top of a git checkout is refused before anything is sent", async () => {
  const p = await publishing();
  await put(p.checkout, echoing("second"));
  const sent = vi.spyOn(globalThis, "fetch");
  const inside = join(p.checkout, "tasks");
  const args = ["--server", p.args[1] ?? "", "--workspace", inside, "--message", "x"];
  const line = `The workspace ${JSON.stringify(inside)} is not the top of a git checkout, so nothing can be published from it`;
  expect(await captured(publishCommand, args)).toEqual({ status: 1, log: [], error: [line] });
  expect(sent).not.toHaveBeenCalled();
});

test("a checkout that lacks the server's commit is told to fetch it and move onto it", async () => {
  const p = await publishing();
  const other = join(await scratch(), "other");
  init(other);
  await put(other, echoing("other"));
  commit(other);
  const args = ["--server", p.args[1] ?? "", "--workspace", other, "--message", "x"];
  const line = `The checkout's HEAD does not descend from the server's commit ${p.head.slice(0, 12)}: fetch it, rebase or merge the checkout onto it, then try again`;
  expect(await captured(publishCommand, args)).toEqual({ status: 1, log: [], error: [line] });
  expect(await drafts(p.port)).toEqual(none);
});

/**
 * Run `before` once, just before the command's request with `method` reaches the server: by default its write of the
 * draft, after it read the draft.
 */
function beforeWrite(before: () => Promise<void>, method = "PUT") {
  const original = globalThis.fetch;
  let done = false;
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (init?.method === method && !done) {
      done = true;
      await before();
    }
    return original(input, init);
  });
  onTestFinished(() => {
    spy.mockRestore();
  });
}

test("the replay judges each case as the draft holds it, not as the checkout holds it by then", async () => {
  const ignored = { ".gitignore": "tasks/echo/cases/ignored.json\n" };
  // `b` and `kept` fail on the server's commit and pass on the checkout's task file, which the draft changes.
  const p = await publishing({ ...ignored, ...echoCase("b", "second"), ...echoCase("kept", "second") });
  await put(p.checkout, { ...echoing("second"), ...echoCase("a", "second"), ...echoCase("b", "wrong") });
  // Ignored, so the draft never holds it.
  await put(p.checkout, echoCase("ignored", "wrong"));
  // Once the overlay is taken: `b` would now pass and `kept` fail, had the replay read them from the checkout.
  beforeWrite(() => put(p.checkout, { ...echoCase("b", "second"), ...echoCase("kept", "wrong") }), "POST");
  const got = await captured(publishCommand, [...p.args, "--message", "x"]);
  expect(got).toMatchObject({ status: 1, error: ["A saved case failed, so nothing was published"] });
  expect(got.log.filter(line => !line.startsWith(" "))).toEqual(["ok echo a", "FAIL echo b", "ok echo kept"]);
  expect([await drafts(p.port), p.branch()]).toEqual([none, p.head]);
});

test("a server that moves between the write and the publish of the draft publishes nothing", async () => {
  const p = await publishing();
  await put(p.checkout, echoing("second"));
  let moved = "";
  // The newer commit changes another file than the checkout, so a publish without base would be forwarded onto it.
  beforeWrite(async () => {
    moved = await p.advance({ "tasks/spare/task.ts": "export default () => ({ later: true });\n" });
    expect((await call(p.port, "POST", "/pull", "")).status).toBe(200);
  }, "POST");
  const got = await captured(publishCommand, [...p.args, "--message", "x"]);
  const line =
    "The server answered 409 stale: the server deployed another commit after the draft was written, so fetch it, move the checkout onto it, then try again";
  expect(got).toEqual({ status: 1, log: [noCase], error: [line] });
  expect([p.branch(), p.server.commit, p.seen("published")]).toEqual([moved, moved, []]);
});

test("a server that moves between the read and the write of the draft changes no draft and publishes nothing", async () => {
  const p = await publishing();
  await p.draft("checkout", echoing("theirs"));
  const theirs = (await call(p.port, "GET", "/drafts/checkout")).json;
  await put(p.checkout, echoing("second"));
  let moved = "";
  beforeWrite(async () => {
    moved = await p.advance(echoing("later"));
    expect((await call(p.port, "POST", "/pull", "")).status).toBe(200);
  });
  const got = await captured(publishCommand, [...p.args, "--message", "x"]);
  const line = `The server moved from ${p.head.slice(0, 12)} while the changes were sent, so nothing was published: fetch its commit, move the checkout onto it, then try again`;
  expect(got).toEqual({ status: 1, log: [noCase], error: [line] });
  expect((await call(p.port, "GET", "/drafts/checkout")).json).toEqual(theirs);
  expect(theirs).toMatchObject({ base: p.head, overlay: echoing("theirs") });
  expect([p.branch(), p.server.commit, p.seen("published")]).toEqual([moved, moved, []]);
});

test("another writer's write between the read and the write of the draft is a conflict that keeps theirs", async () => {
  const p = await publishing();
  await put(p.checkout, echoing("second"));
  beforeWrite(async () => {
    await p.draft("checkout", echoing("theirs"));
  });
  const got = await captured(publishCommand, [...p.args, "--message", "x"]);
  const line = "The server answered 409 conflict: another writer changed the draft meanwhile, so try again";
  expect(got).toEqual({ status: 1, log: [noCase], error: [line] });
  expect((await call(p.port, "GET", "/drafts/checkout")).json).toMatchObject({
    base: p.head,
    overlay: echoing("theirs"),
  });
  expect([p.branch(), p.seen("published")]).toEqual([p.head, []]);
});

test("a draft named checkout on an older commit is replaced in one write, and the publish goes through", async () => {
  const p = await publishServer(files, { overlays: true });
  await p.draft("checkout", echoing("old draft"));
  const later = await p.advance({
    "tasks/later/task.yaml": manifest(),
    "tasks/later/task.ts": "export default () => ({});\n",
  });
  expect((await call(p.port, "POST", "/pull", "")).status).toBe(200);
  const checkout = await clone(p.root);
  await put(checkout, echoing("second"));
  const args = ["--server", `http://127.0.0.1:${String(p.port)}`, "--workspace", checkout, "--message", "x"];
  const got = await captured(publishCommand, args);
  expect(got).toMatchObject({ status: 0, error: [hint(p.branch())] });
  expect(git(p.root, "log", "-1", "--format=%P", p.branch())).toBe(later);
  expect(git(p.root, "cat-file", "blob", p.branch() + ":tasks/echo/task.ts")).toBe(
    echoing("second")["tasks/echo/task.ts"].trim(),
  );
  // The fixture's own write, then the command's one.
  expect(p.seen("draft stored")).toHaveLength(2);
  expect(p.seen("draft deleted")).toEqual([]);
  expect(await drafts(p.port)).toEqual(none);
});

test("--draft names the draft the publish goes through", async () => {
  const p = await publishing();
  await put(p.checkout, echoing("second"));
  const got = await captured(publishCommand, [...p.args, "--message", "x", "--draft", "mine-2"]);
  expect(got.status).toBe(0);
  expect(JSON.parse(got.log.at(-1) ?? "")).toEqual({ commit: p.branch(), previous: p.head, draft: "mine-2" });
  expect(p.seen("draft stored")).toMatchObject([{ name: "mine-2" }]);
});

test.each(["Main", "-a", "a/b", "../commit", "", "a".repeat(64)])(
  "the draft name %j is refused before anything is sent",
  async name => {
    const sent = vi.spyOn(globalThis, "fetch");
    const args = ["--server", "http://127.0.0.1:9", "--workspace", ".", "--message", "x", "--draft=" + name];
    const line = "A draft name is 1 to 63 characters of a-z, 0-9 and -, and does not start with -";
    expect(await captured(publishCommand, args)).toEqual({ status: 1, log: [], error: [line] });
    expect(sent).not.toHaveBeenCalled();
  },
);

test("a branch that moved without a pull is refused as behind", async () => {
  const p = await publishing();
  await put(p.checkout, echoing("second"));
  await p.advance({ "tasks/later/task.yaml": manifest(), "tasks/later/task.ts": "export default () => ({});\n" });
  const line =
    "The server answered 409 behind: commits reached the branch that no pull has deployed, so pull on the server first";
  expect(await captured(publishCommand, [...p.args, "--message", "x"])).toEqual({
    status: 1,
    log: [noCase],
    error: [line],
  });
  expect(p.seen("published")).toEqual([]);
});

test("a server without --publish is named as one to start with it", async () => {
  const p = await publishing();
  const server = await openServer({
    workspace: p.root,
    ref: "main",
    overlays: true,
    memory: true,
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fakeInference().driver),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  await put(p.checkout, echoing("second"));
  const args = ["--server", `http://127.0.0.1:${String(server.apiPort)}`, "--workspace", p.checkout, "--message", "x"];
  const line = "The server answered 403 publish_off: start it with --publish to publish a checkout's changes";
  expect(await captured(publishCommand, args)).toEqual({ status: 1, log: [noCase], error: [line] });
});

test("a server without --overlays fails each case as test fails it, and publishes nothing", async () => {
  const p = await publishServer({ ...files, ...echoCase("changed", "second") });
  const checkout = await clone(p.root);
  await put(checkout, echoing("second"));
  const args = ["--server", `http://127.0.0.1:${String(p.port)}`, "--workspace", checkout, "--message", "x"];
  const line = "The server answered 403 overlays_off: start it with --overlays to send a checkout's changes";
  expect(await captured(publishCommand, args)).toEqual({
    status: 1,
    log: ["FAIL echo changed", "  " + line],
    error: ["A saved case failed, so nothing was published"],
  });
  expect(await drafts(p.port)).toEqual(none);
});

test("a type error in the checkout prints the check's diagnostics as check prints them", async () => {
  const p = await publishing();
  await put(p.checkout, {
    "tasks/echo/task.ts": 'const n: number = "x";\nexport default (input: object) => ({ ...input, n });\n',
  });
  const got = await captured(publishCommand, [...p.args, "--message", "x"]);
  // check prints the commit it checked too, which a publish's answer does not hold.
  const answer = JSON.parse((await captured(checkCommand, p.args)).log[0] ?? "") as { commit?: string };
  delete answer.commit;
  const line = "The server answered 422 rejected: the checkout's changes do not pass the server's check";
  expect(got).toEqual({ status: 1, log: [noCase, JSON.stringify(answer, null, 2)], error: [line] });
  expect(answer).toMatchObject({ ok: false, diagnostics: [{ file: "tasks/echo/task.ts" }] });
  expect(p.branch()).toBe(p.head);
});

test("a message the server refuses prints its code and message", async () => {
  const p = await publishing();
  await put(p.checkout, echoing("second"));
  const line = 'The server answered 400 invalid: "Expected text at /message"';
  expect(await captured(publishCommand, [...p.args, "--message", ""])).toEqual({
    status: 1,
    log: [noCase],
    error: [line],
  });
  expect(p.branch()).toBe(p.head);
});

test("the quasit executable runs the client's publish command", async () => {
  const main = fileURLToPath(new URL("../../dist/main.js", import.meta.url));
  const child = spawn(process.execPath, [main, "publish"], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const [code] = (await once(child, "exit")) as [number | null];
  expect({ code, stderr }).toEqual({ code: 1, stderr: publishUsage + "\n" });
});
