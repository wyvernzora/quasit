import { rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { commit, git } from "../../../../../test/git-fixture.js";
import { call } from "../../support/api-workspace.js";
import { manifest } from "../../support/pull-workspace.js";
import { echoing, repository, serveAt } from "../../support/ref-workspace.js";
import { put } from "../../support/server-workspace.js";

vi.setConfig({ testTimeout: 60_000 });

const first = echoing("first");
const second = echoing("second");
const added = { "tasks/added/task.yaml": manifest(), "tasks/added/task.ts": "export default () => ({});\n" };

/** A repository whose `main` holds `first`, then `second` with the task `added`, and a branch `side` off the first. */
async function moved() {
  const { root, head } = await repository(first);
  git(root, "branch", "side");
  await put(root, { ...second, ...added });
  const next = commit(root, "Second");
  git(root, "checkout", "-q", "side");
  await put(root, echoing("side"));
  const side = commit(root, "Side");
  git(root, "checkout", "-q", "main");
  return { root, head, next, side };
}

const files = async (port: number, commit: string, method = "GET") => {
  const { status, json, text } = await call(port, method, "/files?commit=" + encodeURIComponent(commit));
  return method === "HEAD" ? [status, text] : [status, json];
};

const sorted = (texts: Record<string, string>) => Object.fromEntries(Object.entries(texts).sort());

test("answers the task files an ancestor of the deployed commit held, and the deployed commit's own", async () => {
  const { root, head, next } = await moved();
  const { port } = await serveAt(root, "main");
  expect(await files(port, head)).toEqual([200, { files: sorted(first), commit: head }]);
  expect(await files(port, next)).toEqual([200, { files: sorted({ ...second, ...added }), commit: next }]);
  const now = await call(port, "GET", "/files");
  expect(now.json).toEqual({ files: sorted({ ...second, ...added }), commit: next, overlays: false, save: false });
  expect(await files(port, head, "HEAD")).toEqual([200, ""]);
});

test("includes the saved cases a commit held, as GET /files does", async () => {
  const { root, head } = await repository(first);
  const kept = { "tasks/echo/cases/one.json": '{ "input": { "id": 1 } }\n' };
  await put(root, kept);
  const next = commit(root, "Add a case");
  const { port } = await serveAt(root, "main");
  expect(await files(port, head)).toEqual([200, { files: sorted(first), commit: head }]);
  expect(await files(port, next)).toEqual([200, { files: sorted({ ...first, ...kept }), commit: next }]);
  expect((await call(port, "GET", "/files")).json).toMatchObject({ files: sorted({ ...first, ...kept }) });
});

test("answers not_found for any other name, without saying which kind it was", async () => {
  const { root, head, next, side } = await moved();
  const { port } = await serveAt(root, "main");
  const tree = git(root, "rev-parse", "main^{tree}");
  const blob = git(root, "rev-parse", "main:tasks/echo/task.ts");
  const unknown = "0123456789abcdef0123456789abcdef01234567";
  const dashed = "-" + next.slice(1);
  for (const name of [side, head.slice(0, 12), unknown, dashed, "--all", "main", next.toUpperCase(), tree, blob]) {
    expect([name, ...(await files(port, name))]).toEqual([name, 404, { code: "not_found" }]);
  }
});

test("refuses repeated or empty names, and answers an ancestor whose files do not load as GET /files does", async () => {
  const { root, head } = await repository({ ...first, "tasks/broken/task.yaml": "description: [\n" });
  await put(root, { "tasks/broken/task.yaml": manifest(), "tasks/broken/task.ts": "export default () => ({});\n" });
  commit(root, "Fix");
  const { port } = await serveAt(root, "main");
  const [status, json] = await files(port, head);
  expect([status, (json as { code: string }).code]).toEqual([400, "invalid"]);
  expect((json as { message: string }).message).toContain(head.slice(0, 12) + ":tasks/broken/task.yaml");
  expect((await call(port, "GET", `/files?commit=${head}&commit=${head}`)).json).toEqual({
    code: "invalid",
    message: "query/commit must be string",
  });
  expect((await call(port, "GET", "/files?commit=")).json).toEqual({
    code: "invalid",
    message: "query/commit must NOT have fewer than 1 characters",
  });
});

test("is unavailable once the repository cannot be read, and the server stays up", async () => {
  const { root, head } = await moved();
  const { port } = await serveAt(root, "main");
  await rm(join(root, ".git/objects"), { recursive: true });
  expect(await files(port, head)).toEqual([503, { code: "unavailable" }]);
  expect(await call(port, "GET", "/runs")).toMatchObject({ status: 200 });
});

test("a server that reads a working tree refuses the parameter as invalid", async () => {
  const { root, head } = await moved();
  const { port } = await serveAt(root);
  expect(await files(port, head)).toEqual([400, { code: "invalid" }]);
  expect(await call(port, "GET", "/files")).toMatchObject({
    status: 200,
    json: { files: sorted({ ...second, ...added }) },
  });
});
