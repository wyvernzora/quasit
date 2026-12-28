import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { apiServer, call } from "../support/api-workspace.js";

// A load of the workspace can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const manifest = "description: Echo\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n";
const code = "export default (input: object) => ({ ...input });\n";
const task = (directory: string) => ({ [`${directory}/task.yaml`]: manifest, [`${directory}/task.ts`]: code });
const one = '{ "input": { "id": 1 } }\n';
const other = '{ "input": { "id": 2 } }\n';

const own = {
  ...task("tasks/echo"),
  ...task("tasks/gone"),
  "tasks/echo/cases/old.json": one,
  "tasks/echo/cases/kept.json": one,
  "tasks/gone/cases/a.json": one,
  "tasks/gone/cases/b.json": one,
};

const save = (port: number, overlay: unknown) => call(port, "POST", "/files", JSON.stringify({ overlay }));

/** The names in `directory` of the workspace, sorted, or undefined when it does not exist. */
const names = async (workspace: string, directory: string) =>
  (await readdir(join(workspace, directory)).catch(() => undefined))?.sort();

test("a save writes, replaces and deletes a task's cases, and answers them with the files", async () => {
  const { port, workspace } = await apiServer(own, undefined, {}, { save: true });
  const overlay = {
    "tasks/echo/cases/new.json": other,
    "tasks/echo/cases/old.json": other,
    "tasks/echo/cases/kept.json": null,
  };
  const got = await save(port, overlay);
  expect(got.status).toBe(200);
  const files = (got.json as { files: Record<string, string> }).files;
  expect(Object.keys(files).filter(path => path.includes("/cases/"))).toEqual([
    "tasks/echo/cases/new.json",
    "tasks/echo/cases/old.json",
    "tasks/gone/cases/a.json",
    "tasks/gone/cases/b.json",
  ]);
  expect(files["tasks/echo/cases/old.json"]).toBe(other);
  expect(await names(workspace, "tasks/echo/cases")).toEqual(["new.json", "old.json"]);
  expect(await readFile(join(workspace, "tasks/echo/cases/new.json"), "utf8")).toBe(other);
});

test("a save that deletes one of a task's cases keeps the others", async () => {
  const { port, workspace } = await apiServer(own, undefined, {}, { save: true });
  const got = await save(port, { "tasks/echo/cases/kept.json": null });
  expect(got.status).toBe(200);
  expect(await names(workspace, "tasks/echo/cases")).toEqual(["old.json"]);
});

test("a save that deletes a task's last case removes its emptied cases directory", async () => {
  const { port, workspace } = await apiServer(own, undefined, {}, { save: true });
  const got = await save(port, { "tasks/gone/cases/a.json": null, "tasks/gone/cases/b.json": null });
  expect(got.status).toBe(200);
  expect(await names(workspace, "tasks/gone")).toEqual(["task.ts", "task.yaml"]);
});

test("a save that deletes a task with every one of its cases removes its directory", async () => {
  const { port, workspace } = await apiServer(own, undefined, {}, { save: true });
  const gone = { "tasks/gone/task.yaml": null, "tasks/gone/task.ts": null };
  const got = await save(port, { ...gone, "tasks/gone/cases/a.json": null, "tasks/gone/cases/b.json": null });
  expect(got.status).toBe(200);
  expect(await names(workspace, "tasks")).toEqual(["echo"]);
});

const notes = { "tasks/gone/cases/notes.md": "Notes.\n" };

test.each([
  // Only another case is left in cases/.
  ["one of its cases", {}, { "tasks/gone/cases/a.json": null }, ["a.json", "b.json"]],
  // Every case goes, but a file that is no case is left in cases/.
  [
    "its cases but not another file in cases/",
    notes,
    { "tasks/gone/cases/a.json": null, "tasks/gone/cases/b.json": null },
    ["a.json", "b.json", "notes.md"],
  ],
])("refuses to delete a task and %s, which a load would refuse, and writes nothing", async (_, extra, cases, kept) => {
  const { port, workspace } = await apiServer({ ...own, ...extra }, undefined, {}, { save: true });
  const got = await save(port, { "tasks/gone/task.yaml": null, "tasks/gone/task.ts": null, ...cases });
  expect([got.status, got.json]).toEqual([
    400,
    { code: "invalid", message: "Overlay: tasks/gone/cases would be left behind, and an overlay cannot delete it" },
  ]);
  expect(await names(workspace, "tasks/gone/cases")).toEqual(kept);
});

test("refuses a case beside no task, and writes nothing", async () => {
  const { port, workspace } = await apiServer(own, undefined, {}, { save: true });
  const got = await save(port, { "tasks/nope/cases/a.json": one });
  expect(got.status).toBe(400);
  expect(got.json).toEqual({
    code: "invalid",
    message: `tasks/nope/cases/a.json: A case must lie beside a task's files, and tasks/nope/ holds no task under the overlay`,
  });
  expect(await names(workspace, "tasks")).toEqual(["echo", "gone"]);
});

test("refuses to delete a file of a task in a directory named cases, which is no case, and deletes nothing", async () => {
  const { port, workspace } = await apiServer(
    { ...own, ...task("tasks/ns/cases"), "tasks/ns/cases/data.json": one },
    undefined,
    {},
    { save: true },
  );
  const got = await save(port, { "tasks/ns/cases/data.json": null });
  expect([got.status, got.json]).toEqual([
    400,
    {
      code: "invalid",
      message: `tasks/ns/cases/data.json: A case must lie beside a task's files, and tasks/ns/ holds no task without the overlay`,
    },
  ]);
  expect(await names(workspace, "tasks/ns/cases")).toEqual(["data.json", "task.ts", "task.yaml"]);
});
