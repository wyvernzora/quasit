import { rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { commit, git, init, scratch } from "../../../../../test/git-fixture.js";
import { call } from "../../support/api-workspace.js";
import { manifest } from "../../support/pull-workspace.js";
import { echoing, repository, serveAt } from "../../support/ref-workspace.js";
import { put } from "../../support/server-workspace.js";

vi.setConfig({ testTimeout: 60_000 });

/** The fixture's committer date, which every commit it makes carries. */
const committedAt = Date.parse("2026-01-01T00:00:00Z");

const other = { "tasks/echoes/task.yaml": manifest(), "tasks/echoes/task.ts": "export default () => ({});\n" };

/**
 * A repository whose first commit holds `echo` and `echoes`, then `changes` commits that each change `echo`, with one
 * more that changes only `echoes` after the first of them. Its commits that changed `echo` are answered newest first.
 */
async function changed(changes: number) {
  const { root, head } = await repository({ ...echoing("0"), ...other });
  const echoed = [{ commit: head, message: "Change tasks", committedAt }];
  for (let at = 1; at <= changes; at++) {
    await put(root, echoing(String(at)));
    echoed.unshift({ commit: commit(root, "Echo " + String(at)), message: "Echo " + String(at), committedAt });
    if (at === 1) {
      await put(root, { "tasks/echoes/task.ts": "export default () => ({ other: true });\n" });
      commit(root, "Only the other task");
    }
  }
  return { root, echoed };
}

const history = (port: number, query: string, method = "GET") => call(port, method, "/history?" + query);

test("lists the commits that changed a task newest first, fifty a page, and pages on through the cursor", async () => {
  const { root, echoed } = await changed(52);
  const { port } = await serveAt(root, "main");
  const first = await history(port, "task=echo");
  expect([first.status, first.json]).toEqual([200, { commits: echoed.slice(0, 50), cursor: echoed[49]?.commit }]);
  const second = await history(port, "task=echo&cursor=" + String(echoed[49]?.commit));
  expect([second.status, second.json]).toEqual([200, { commits: echoed.slice(50) }]);
  // A cursor with exactly a page after it has no cursor of its own.
  const full = await history(port, "task=echo&cursor=" + String(echoed[2]?.commit));
  expect([full.status, full.json]).toEqual([200, { commits: echoed.slice(3) }]);
  // A cursor that changed the task itself, with one more than a page after it, still pages on.
  const more = await history(port, "task=echo&cursor=" + String(echoed[1]?.commit));
  expect([more.status, more.json]).toEqual([200, { commits: echoed.slice(2, 52), cursor: echoed[51]?.commit }]);
  const last = await history(port, "task=echo&cursor=" + String(echoed[51]?.commit));
  expect([last.status, last.json]).toEqual([200, { commits: echoed.slice(52) }]);
  const others = await history(port, "task=echoes");
  expect((others.json as { commits: { message: string }[] }).commits.map(({ message }) => message)).toEqual([
    "Only the other task",
    "Change tasks",
  ]);
});

test("refuses a missing, empty or repeated task or cursor as invalid, and an unknown or a mounted task as not_found", async () => {
  const service = join(await scratch(), "service");
  init(service);
  await put(service, { "echo/task.yaml": manifest(), "echo/task.ts": "export default () => ({});\n" });
  commit(service);
  const { root } = await repository({ ...echoing("first"), "mounts.yaml": "bundle: { path: vendor/service }\n" });
  git(root, "submodule", "add", "-q", service, "vendor/service");
  commit(root);
  const { port } = await serveAt(root, "main");
  const answer = async (query: string) => {
    const { status, json } = await history(port, query);
    return [status, json];
  };
  const invalid = (message: string) => [400, { code: "invalid", message }];
  expect(await answer("")).toEqual(invalid("query must have required property 'task'"));
  expect(await answer("task=echo&task=echo")).toEqual(invalid("query/task must be string"));
  expect(await answer("task=")).toEqual(invalid("query/task must NOT have fewer than 1 characters"));
  expect(await answer("task=echo&cursor=")).toEqual(invalid("query/cursor must NOT have fewer than 1 characters"));
  expect(await answer("task=echo&cursor=a&cursor=b")).toEqual(invalid("query/cursor must be string"));
  expect(await answer("task=nothing")).toEqual([404, { code: "not_found" }]);
  expect(await answer("task=bundle/echo")).toEqual([404, { code: "not_found" }]);
  expect((await answer("task=echo"))[0]).toBe(200);
});

test("refuses a deployed commit that does not load as the files are refused, though the tasks are still listed", async () => {
  const { root } = await repository({ ...echoing("first"), "tasks/broken/task.yaml": "description: Broken\n" });
  const { port } = await serveAt(root, "main");
  const files = await call(port, "GET", "/files");
  expect(files).toMatchObject({ status: 400, json: { code: "invalid" } });
  const { status, json } = await history(port, "task=echo");
  expect([status, json]).toEqual([400, files.json]);
  expect(await call(port, "GET", "/tasks")).toMatchObject({ status: 200, json: { tasks: [{ name: "echo" }] } });
});

test("refuses a cursor that names no commit of the history as invalid", async () => {
  const { root, echoed } = await changed(2);
  git(root, "checkout", "-q", "-b", "side");
  await put(root, echoing("side"));
  const side = commit(root, "Side");
  git(root, "checkout", "-q", "main");
  const { port } = await serveAt(root, "main");
  const head = String(echoed[0]?.commit);
  for (const cursor of [side, head.slice(0, 12), "main", "-" + head.slice(1), "--all", "nothing", head.toUpperCase()]) {
    const { status, json } = await history(port, "task=echo&cursor=" + encodeURIComponent(cursor));
    expect([cursor, status, json]).toEqual([cursor, 400, { code: "invalid" }]);
  }
  expect((await history(port, "task=echo&cursor=" + head)).json).toEqual({ commits: echoed.slice(1) });
});

test("answers GET and HEAD, lists them for any other method, and is unavailable once the repository cannot be read", async () => {
  const { root } = await changed(1);
  const { port } = await serveAt(root, "main");
  const head = await history(port, "task=echo", "HEAD");
  expect([head.status, head.text]).toEqual([200, ""]);
  const deleted = await history(port, "task=echo", "DELETE");
  expect([deleted.status, deleted.json, deleted.headers.allow]).toEqual([
    405,
    { code: "method_not_allowed" },
    "GET, HEAD",
  ]);
  await rm(join(root, ".git/objects"), { recursive: true });
  expect(await history(port, "task=echo")).toMatchObject({ status: 503, json: { code: "unavailable" } });
  expect(await call(port, "GET", "/runs")).toMatchObject({ status: 200 });
});

test("a server that reads a working tree has no such route", async () => {
  const { root } = await changed(1);
  const { port } = await serveAt(root);
  expect(await history(port, "task=echo")).toMatchObject({ status: 404, json: { code: "not_found" } });
  expect(await history(port, "task=echo", "DELETE")).toMatchObject({ status: 404, json: { code: "not_found" } });
});
