import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { openServer } from "@quasit/server";

import { apiServer, call } from "../support/api-workspace.js";
import { repository } from "../support/ref-workspace.js";
import { fakeInference, put } from "../support/server-workspace.js";

// A load of the workspace can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const manifest = "description: Echo\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n";
const code = "export default (input: object) => ({ ...input });\n";
const task = (directory: string, text = code) => ({
  [`${directory}/task.yaml`]: manifest,
  [`${directory}/task.ts`]: text,
});

const own = { ...task("tasks/support/echo"), ...task("tasks/ns/only"), ...task("tasks/gone") };

/** Every entry under the workspace, a directory as `null` and a file as its text, by its path from the root. */
async function tree(root: string) {
  const found: Record<string, string | null> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    found[path.slice(root.length + 1)] = entry.isDirectory() ? null : await readFile(path, "utf8");
  }
  return found;
}

const save = (port: number, overlay: unknown) => call(port, "POST", "/files", JSON.stringify({ overlay }));

test("without --save a save is refused before its body is read, and GET /files says so", async () => {
  const { port, workspace } = await apiServer(own, undefined, {}, { overlays: true });
  const before = await tree(workspace);
  for (const body of ["not json", JSON.stringify({ overlay: { "tasks/gone/task.ts": null } }), "{}"]) {
    const got = await call(port, "POST", "/files", body);
    expect({ status: got.status, json: got.json }).toEqual({ status: 403, json: { code: "save_off" } });
  }
  expect((await call(port, "GET", "/files")).json).toMatchObject({ overlays: true, save: false });
  expect(await tree(workspace)).toEqual(before);
});

test("with --save a save writes and deletes files, removes the directories it empties and answers the files", async () => {
  const { port, workspace } = await apiServer(own, undefined, {}, { save: true });
  const changed = code.replace("...input", "...input, changed: true");
  const deleted = { "tasks/ns/only/task.yaml": null, "tasks/ns/only/task.ts": null };
  const overlay = { "tasks/support/echo/task.ts": changed, ...task("tasks/added"), ...deleted };
  const got = await save(port, { ...overlay, "tasks/gone/task.yaml": null, "tasks/gone/task.ts": null });
  const files = { ...task("tasks/added"), ...task("tasks/support/echo", changed) };
  expect({ status: got.status, json: got.json }).toEqual({
    status: 200,
    json: { files: Object.fromEntries(Object.entries(files).sort()), overlays: false, save: true },
  });
  expect(await tree(workspace)).toEqual({
    tasks: null,
    "tasks/added": null,
    "tasks/support": null,
    "tasks/support/echo": null,
    ...files,
  });
  expect((await call(port, "GET", "/files")).json).toEqual(got.json);
});

test("refuses an overlay under which the workspace does not load, and writes nothing", async () => {
  const { port, workspace } = await apiServer(own, undefined, {}, { save: true });
  const before = await tree(workspace);
  const got = await save(port, { ...task("tasks/added"), "tasks/support/echo/task.yaml": "description: [\n" });
  expect(got.status).toBe(400);
  expect(got.json).toEqual({ code: "invalid", message: expect.stringContaining("tasks/support/echo") as string });
  expect(await tree(workspace)).toEqual(before);
});

test.each(["quasit.yaml", "workflows/flow/task.yaml"])(
  "refuses an overlay at %s, which the catalog refuses with its message, and writes nothing",
  async path => {
    const { port, workspace } = await apiServer(own, undefined, {}, { save: true });
    const before = await tree(workspace);
    const got = await save(port, { [path]: manifest });
    expect(got.status).toBe(400);
    const message = `Overlay ${JSON.stringify(path)}: Expected a path under tasks/`;
    expect(got.json).toEqual({ code: "invalid", message });
    expect(await tree(workspace)).toEqual(before);
  },
);

test.each([
  ["a README", { "tasks/gone/README.md": "Gone.\n" }, [], "tasks/gone/README.md"],
  ["saved cases", { "tasks/gone/cases/one.json": "{}\n" }, [], "tasks/gone/cases"],
  ["an empty cases directory", {}, ["tasks/gone/cases"], "tasks/gone/cases"],
])(
  "refuses to delete a task whose directory keeps %s, which a load would refuse, and writes nothing",
  async (_, kept, directories, named) => {
    const { port, workspace } = await apiServer({ ...own, ...kept }, undefined, {}, { save: true });
    for (const directory of directories) {
      await mkdir(join(workspace, directory), { recursive: true });
    }
    const before = await tree(workspace);
    const got = await save(port, { "tasks/gone/task.yaml": null, "tasks/gone/task.ts": null, ...task("tasks/added") });
    expect(got.status).toBe(400);
    const message = `Overlay: ${named} would be left behind, and an overlay cannot delete it`;
    expect(got.json).toEqual({ code: "invalid", message });
    expect(await tree(workspace)).toEqual(before);
  },
);

test("deletes a task whose directory keeps the tasks below it, which still load", async () => {
  const { port, workspace } = await apiServer({ ...own, ...task("tasks/gone/child") }, undefined, {}, { save: true });
  const got = await save(port, { "tasks/gone/task.yaml": null, "tasks/gone/task.ts": null });
  expect(got.status).toBe(200);
  expect(Object.keys((got.json as { files: object }).files)).toContain("tasks/gone/child/task.yaml");
  expect((await readdir(join(workspace, "tasks/gone"))).sort()).toEqual(["child"]);
});

test("names a broken file of the working tree from the workspace root when it refuses a save", async () => {
  const { port, workspace } = await apiServer(own, undefined, {}, { save: true });
  await put(workspace, { "tasks/broken/task.yaml": "description: [\n", "tasks/broken/task.ts": code });
  const got = await save(port, task("tasks/added"));
  expect(got.status).toBe(400);
  expect(got.json).toEqual({
    code: "invalid",
    message: expect.stringMatching(/^tasks\/broken\/task\.yaml: /) as string,
  });
  expect(got.text).not.toContain(workspace);
});

test.each([{}, { overlay: {}, extra: 1 }])("refuses a body of another shape: %j", async body => {
  const { port } = await apiServer(own, undefined, {}, { save: true });
  const got = await call(port, "POST", "/files", JSON.stringify(body));
  expect({ status: got.status, json: got.json }).toEqual({ status: 400, json: { code: "invalid" } });
});

test("refuses to start with --save and --ref, since a commit has no working tree to write", async () => {
  const { root } = await repository(own);
  const opening = openServer({
    workspace: root,
    ref: "main",
    save: true,
    memory: true,
    env: {},
    inference: () => Promise.resolve(fakeInference().driver),
  });
  await expect(opening).rejects.toThrow("--save writes the working tree, and a server that runs a commit has none");
});
