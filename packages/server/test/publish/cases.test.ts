import { expect, test, vi } from "vitest";

import { git } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { manifest } from "../support/pull-workspace.js";
import { checked, publishServer } from "../support/publish-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const one = '{\n  "input": { "id": 1 }\n}\n';
const two = '{\n  "input": { "id": 2 }\n}\n';
const files = { ...checked, "tasks/echo/cases/old.json": one, "tasks/echo/cases/gone.json": one };
const cases = {
  "tasks/echo/cases/new.json": two,
  "tasks/echo/cases/old.json": two,
  "tasks/echo/cases/gone.json": null,
};
const times = { createdAt: expect.any(Number) as number, updatedAt: expect.any(Number) as number };

test("a draft holds case files: written, listed by path and read back as written", async () => {
  const p = await publishServer(files);
  const version = await p.draft("cases", cases);
  expect((await call(p.port, "GET", "/drafts")).json).toEqual({
    drafts: [{ name: "cases", version, base: p.head, ...times, paths: Object.keys(cases).sort() }],
  });
  expect((await call(p.port, "GET", "/drafts/cases")).json).toEqual({
    name: "cases",
    version,
    base: p.head,
    ...times,
    overlay: cases,
  });
});

test.each([
  [
    "a case that is not one",
    { "tasks/echo/cases/bad.json": "[]" },
    'Overlay "tasks/echo/cases/bad.json": Not a case: Expected a JSON object',
  ],
  [
    "a case nested deeper than a case may nest",
    { "tasks/echo/cases/deep.json": '{"input":' + '{"a":'.repeat(6000) + "1" + "}".repeat(6001) },
    'Overlay "tasks/echo/cases/deep.json": Not a case: Expected at most 128 nested levels',
  ],
  [
    "a path in cases/ that is no case file",
    { "tasks/echo/cases/notes.txt": "Notes.\n" },
    'Overlay "tasks/echo/cases/notes.txt": A path in a cases/ directory must be tasks/<task directory>/cases/<name>.json, with a name of lowercase letters, digits, - and _ that starts with a letter or a digit',
  ],
])("a draft write with %s is refused with the catalog's message", async (_, overlay, message) => {
  const p = await publishServer(files);
  const got = await call(p.port, "PUT", "/drafts/bad", JSON.stringify({ version: 0, overlay }));
  expect([got.status, got.json]).toEqual([400, { code: "invalid", message }]);
});

test("a publish adds, changes and deletes case files in its commit, which GET /files then lists", async () => {
  const p = await publishServer(files);
  const answer = await p.publish("cases", await p.draft("cases", cases));
  const to = p.branch();
  expect([answer.status, answer.json]).toEqual([200, { commit: to, previous: p.head, draft: "cases" }]);
  expect(git(p.root, "diff", "--name-status", p.head, to).split("\n")).toEqual([
    "D\ttasks/echo/cases/gone.json",
    "A\ttasks/echo/cases/new.json",
    "M\ttasks/echo/cases/old.json",
  ]);
  for (const path of ["tasks/echo/cases/new.json", "tasks/echo/cases/old.json"])
    expect(git(p.root, "cat-file", "blob", `${to}:${path}`)).toBe(two.trim());
  const listed = (await call(p.port, "GET", "/files")).json as { files: Record<string, string>; commit: string };
  expect(listed.commit).toBe(to);
  expect(Object.entries(listed.files).filter(([path]) => path.includes("/cases/"))).toEqual([
    ["tasks/echo/cases/new.json", two],
    ["tasks/echo/cases/old.json", two],
  ]);
});

test("a publish of a case beside no task is refused by its check, and changes nothing", async () => {
  const p = await publishServer(files);
  const version = await p.draft("stray", { "tasks/nope/cases/one.json": one });
  const before = await p.snapshot();
  const answer = await p.publish("stray", version);
  expect(answer.status).toBe(422);
  expect(JSON.stringify(answer.json)).toContain("A case must lie beside a task's files, and tasks/nope/ holds no task");
  expect(await p.snapshot()).toEqual(before);
});

test("a publish that deletes a file of a task in a directory named cases, which is no case, changes nothing", async () => {
  const task = { "tasks/ns/cases/task.yaml": manifest(), "tasks/ns/cases/task.ts": "export default () => ({});\n" };
  const p = await publishServer({ ...files, ...task, "tasks/ns/cases/data.json": one });
  // A draft is not loaded until it is published.
  const version = await p.draft("data", { "tasks/ns/cases/data.json": null });
  const before = await p.snapshot();
  const answer = await p.publish("data", version);
  expect(answer.status).toBe(422);
  expect(JSON.stringify(answer.json)).toContain("A case must lie beside a task's files, and tasks/ns/ holds no task");
  expect(await p.snapshot()).toEqual(before);
  expect(git(p.root, "cat-file", "blob", `${p.branch()}:tasks/ns/cases/data.json`)).toBe(one.trim());
});

test("a draft over a case a pull changed is stale with its path, and one over another case is not", async () => {
  const p = await publishServer(files);
  const stale = await p.draft("stale", { "tasks/echo/cases/old.json": two });
  const fresh = await p.draft("fresh", { "tasks/echo/cases/gone.json": two });
  const pulled = await p.advance({ "tasks/echo/cases/old.json": '{ "input": {} }\n' });
  expect((await call(p.port, "POST", "/pull", "")).json).toMatchObject({ commit: pulled, changed: true });
  const refused = await p.publish("stale", stale);
  expect([refused.status, refused.json]).toEqual([409, { code: "stale", paths: ["tasks/echo/cases/old.json"] }]);
  const answer = await p.publish("fresh", fresh);
  expect(answer.status).toBe(200);
  expect(git(p.root, "log", "-1", "--format=%P", p.branch())).toBe(pulled);
  expect(git(p.root, "cat-file", "blob", `${p.branch()}:tasks/echo/cases/gone.json`)).toBe(two.trim());
});
