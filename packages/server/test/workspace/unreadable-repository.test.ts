import { rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { type LogEntry, openServer } from "@quasit/server";

import { git } from "../../../../test/git-fixture.js";
import { type Answer, call } from "../support/api-workspace.js";
import { publishServer } from "../support/publish-workspace.js";
import { echoing, repository, serveAt } from "../support/ref-workspace.js";
import { fakeInference } from "../support/server-workspace.js";

// A publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/**
 * Delete the tree of `tasks/` at `HEAD` from the object store, so the commit and its branch still read but loading
 * its tasks fails inside git, and answer what git says when it is read.
 */
async function lose(root: string) {
  const tree = git(root, "rev-parse", "HEAD:tasks");
  await rm(join(root, ".git/objects", tree.slice(0, 2), tree.slice(2)));
  try {
    git(root, "ls-tree", "-r", "HEAD", "--", "tasks");
  } catch (error) {
    return String((error as { stderr: unknown }).stderr).trim();
  }
  throw new Error("The tree still reads");
}

/**
 * Delete the blob of `tasks/echo/task.ts` at `HEAD`, which git's batch read reports as missing without failing, and
 * answer what git says when it is read alone.
 */
async function loseBlob(root: string) {
  const blob = git(root, "rev-parse", "HEAD:tasks/echo/task.ts");
  await rm(join(root, ".git/objects", blob.slice(0, 2), blob.slice(2)));
  try {
    git(root, "cat-file", "-p", "HEAD:tasks/echo/task.ts");
  } catch (error) {
    return String((error as { stderr: unknown }).stderr).trim();
  }
  throw new Error("The blob still reads");
}

/** The answer is `503` `unavailable` alone, so it quotes nothing of what git said. */
function unavailable(answer: Answer, said: string) {
  expect(said).toMatch(/^(error|fatal): /);
  expect([answer.status, answer.text]).toEqual([503, JSON.stringify({ code: "unavailable" })]);
}

test.each([
  ["GET", "/files", undefined],
  ["GET", "/tasks", undefined],
  ["POST", "/check", "{}"],
])("%s %s of a repository whose tasks cannot be read is unavailable", async (method, path, body) => {
  const { root } = await repository(echoing("first"));
  const { port } = await serveAt(root, "main");
  const said = await lose(root);
  unavailable(await call(port, method, path, body), said);
  expect(await call(port, "GET", "/runs")).toMatchObject({ status: 200 });
});

test.each([
  ["GET", "/files", undefined],
  ["POST", "/check", "{}"],
])("%s %s of a repository that lost a task file's blob is unavailable", async (method, path, body) => {
  const { root } = await repository(echoing("first"));
  const { port } = await serveAt(root, "main");
  const said = await loseBlob(root);
  unavailable(await call(port, method, path, body), said);
});

test("a test run under an overlay over a repository whose tasks cannot be read is unavailable, and starts nothing", async () => {
  const { root } = await repository(echoing("first"));
  const server = await openServer({
    workspace: root,
    ref: "main",
    memory: true,
    overlays: true,
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fakeInference().driver),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  const port = server.apiPort ?? 0;
  const said = await lose(root);
  const overlay = { "tasks/echo/task.ts": echoing("overlay")["tasks/echo/task.ts"] };
  const body = JSON.stringify({ task: "echo", input: {}, test: {}, overlay });
  unavailable(await call(port, "POST", "/runs", body), said);
  expect((await call(port, "GET", "/runs")).json).toEqual({ runs: [] });
});

test("a server started over a repository whose tasks cannot be read names no part of what git said", async () => {
  const { root } = await repository(echoing("first"));
  const said = await lose(root);
  const entries: LogEntry[] = [];
  const server = await openServer({
    workspace: root,
    ref: "main",
    memory: true,
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fakeInference().driver),
    log: entry => entries.push(entry),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  const { json } = await call(server.apiPort ?? 0, "GET", "/settings");
  const message = "The repository could not be read";
  const problem = { path: "/workspace", code: "workspace_invalid", message };
  expect((json as { problems: unknown[] }).problems[0]).toEqual(problem);
  const broken = entries.filter(entry => entry.msg === "workspace broken");
  expect(broken).toEqual([{ level: "error", msg: "workspace broken", code: problem.code, message }]);
  const logged = JSON.stringify(entries);
  // git's line without its prefix, the object it names, and the command that printed it.
  const parts = [said.replace(/^\w+: /, ""), ...said.split(" ").filter(word => word.length > 6), "ls-tree"];
  for (const part of parts) expect(logged).not.toContain(part);
});

test("a publish whose check cannot read the repository is unavailable, and publishes nothing", async () => {
  const { root, draft, publish, branch } = await publishServer();
  const version = await draft("change", { "tasks/notify/task.ts": "export default (input: object) => input;\n// x\n" });
  const before = branch();
  const said = await lose(root);
  unavailable(await publish("change", version), said);
  expect(branch()).toBe(before);
});
