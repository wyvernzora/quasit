import { lstat, mkdir, readdir, readFile, realpath, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { beforeEach, expect, test, vi } from "vitest";

import { parseOverlay } from "@quasit/catalog";

import { taskFormats } from "../../src/server/drivers.js";
import { writeOverlay } from "../../src/save/write.js";
import { scratch } from "../../../../test/git-fixture.js";
import { put } from "../support/server-workspace.js";

vi.mock("node:fs/promises", async original => {
  const actual = await original<typeof import("node:fs/promises")>();
  return {
    ...actual,
    lstat: vi.fn(actual.lstat),
    realpath: vi.fn(actual.realpath),
    rename: vi.fn(actual.rename),
    writeFile: vi.fn(actual.writeFile),
  };
});

const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");

beforeEach(() => {
  vi.mocked(lstat).mockImplementation(actual.lstat);
  vi.mocked(realpath).mockImplementation(actual.realpath);
  vi.mocked(rename).mockImplementation(actual.rename);
  vi.mocked(writeFile).mockImplementation(actual.writeFile);
});

const manifest = "description: Echo\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n";
const added = (directory: string) =>
  parseOverlay(
    { [`${directory}/task.yaml`]: manifest, [`${directory}/task.ts`]: "export default () => ({});\n" },
    taskFormats,
  );

/** A workspace with an empty `tasks/` and a directory beside it, outside the workspace. */
async function workspace() {
  const root = await scratch();
  const inside = join(root, "workspace");
  const outside = join(root, "outside");
  await mkdir(join(inside, "tasks"), { recursive: true });
  await mkdir(outside);
  return { inside: await actual.realpath(inside), outside };
}

test("writes a new task into the workspace", async () => {
  const { inside } = await workspace();
  await writeOverlay(inside, added("tasks/new"));
  expect((await readdir(join(inside, "tasks/new"))).sort()).toEqual(["task.ts", "task.yaml"]);
});

test("refuses a path through a symbolic link, and writes nothing", async () => {
  const { inside, outside } = await workspace();
  await symlink(outside, join(inside, "tasks/linked"));
  await expect(writeOverlay(inside, added("tasks/linked/x"))).rejects.toThrow(
    'Overlay "tasks/linked/x/task.yaml": The path passes through a symbolic link at linked',
  );
  expect(await readdir(outside)).toEqual([]);
});

test("refuses to replace a file that is a symbolic link, and writes nothing", async () => {
  const { inside, outside } = await workspace();
  await put(outside, { "task.ts": "export default () => ({});\n" });
  await mkdir(join(inside, "tasks/echo"));
  await symlink(join(outside, "task.ts"), join(inside, "tasks/echo/task.ts"));
  await expect(writeOverlay(inside, added("tasks/echo"))).rejects.toThrow(
    'Overlay "tasks/echo/task.ts": The path passes through a symbolic link at task.ts',
  );
  expect(await readdir(join(inside, "tasks/echo"))).toEqual(["task.ts"]);
});

test("refuses a path through a mount, and writes nothing", async () => {
  const { inside } = await workspace();
  await mkdir(join(inside, "tasks/mounted"));
  vi.mocked(lstat).mockImplementation(async path => {
    const found = await actual.lstat(path);
    // A directory on another file system has another device.
    if (path === join(inside, "tasks/mounted")) {
      Object.assign(found, { dev: found.dev + 1 });
    }
    return found;
  });
  await expect(writeOverlay(inside, added("tasks/mounted/x"))).rejects.toThrow(
    'Overlay "tasks/mounted/x/task.yaml": The path passes through a mount at mounted',
  );
  expect(await readdir(join(inside, "tasks/mounted"))).toEqual([]);
});

test("refuses a path whose nearest existing parent resolves outside the workspace, and writes nothing", async () => {
  const { inside, outside } = await workspace();
  await mkdir(join(inside, "tasks/moved"));
  vi.mocked(realpath).mockImplementation(async path =>
    path === join(inside, "tasks/moved") ? outside : actual.realpath(path),
  );
  await expect(writeOverlay(inside, added("tasks/moved/x"))).rejects.toThrow(
    'Overlay "tasks/moved/x/task.yaml": The path leaves the workspace',
  );
  expect(await readdir(join(inside, "tasks/moved"))).toEqual([]);
});

test("refuses a target that is a directory, and a step on the way that is a file, and writes nothing", async () => {
  const { inside } = await workspace();
  await mkdir(join(inside, "tasks/echo/task.ts"), { recursive: true });
  await expect(writeOverlay(inside, added("tasks/echo"))).rejects.toThrow(
    'Overlay "tasks/echo/task.ts": Expected a regular file',
  );
  expect(await readdir(join(inside, "tasks/echo"))).toEqual(["task.ts"]);
  await put(inside, { "tasks/flat": "not a directory\n" });
  await expect(writeOverlay(inside, added("tasks/flat/x"))).rejects.toThrow(
    'Overlay "tasks/flat/x/task.yaml": Expected a directory at flat',
  );
});

test.each([
  ["into saved cases spelled in another case", ["tasks/echo/cases"], "tasks/echo/Cases", "tasks/echo/cases"],
  ["over a task spelled in another case", ["tasks/echo"], "tasks/Echo", "tasks/echo"],
  ["over a task spelled with the Kelvin sign", ["tasks/\u212Aeep"], "tasks/keep", "tasks/\u212Aeep"],
  ["over a task spelled with the long s", ["tasks/\u017Fupport"], "tasks/support", "tasks/\u017Fupport"],
])("refuses a path %s, and writes nothing", async (_, existing, path, twin) => {
  const { inside } = await workspace();
  for (const directory of existing) {
    await mkdir(join(inside, directory), { recursive: true });
  }
  const before = await readdir(inside, { recursive: true });
  await expect(writeOverlay(inside, added(path))).rejects.toThrow(
    `Overlay "${path}/task.yaml": ${path} differs from ${twin} only in case`,
  );
  expect(await readdir(inside, { recursive: true })).toEqual(before);
});

test("refuses to delete a file by a name spelled in another case, and deletes nothing", async () => {
  const { inside } = await workspace();
  await put(inside, { "tasks/bar/task.yaml": manifest });
  const gone = parseOverlay({ "tasks/BAR/task.yaml": null }, taskFormats);
  await expect(writeOverlay(inside, gone)).rejects.toThrow(
    'Overlay "tasks/BAR/task.yaml": tasks/BAR differs from tasks/bar only in case',
  );
  expect(await readdir(join(inside, "tasks/bar"))).toEqual(["task.yaml"]);
});

test("refuses two new paths of one save that differ only in case, and writes nothing", async () => {
  const { inside } = await workspace();
  const both = parseOverlay(
    { ...Object.fromEntries(added("tasks/new")), ...Object.fromEntries(added("tasks/New")) },
    taskFormats,
  );
  await expect(writeOverlay(inside, both)).rejects.toThrow("tasks/New differs from tasks/new only in case");
  expect(await readdir(join(inside, "tasks"))).toEqual([]);
});

test("writes a file under a temporary name and renames it into place, and a failed rename leaves the file and no temporary", async () => {
  const { inside } = await workspace();
  await put(inside, { "tasks/echo/task.yaml": "description: Old\n" });
  const renamed: string[] = [];
  vi.mocked(rename).mockImplementation(async (from, to) => {
    renamed.push(String(from).slice(inside.length + 1) + " > " + String(to).slice(inside.length + 1));
    return actual.rename(from, to);
  });
  await writeOverlay(inside, parseOverlay({ "tasks/echo/task.yaml": manifest }, taskFormats));
  expect(renamed).toEqual([
    expect.stringMatching(/^tasks\/echo\/\.task\.yaml\.[0-9a-f-]{36}\.tmp > tasks\/echo\/task\.yaml$/),
  ]);
  expect(await readFile(join(inside, "tasks/echo/task.yaml"), "utf8")).toBe(manifest);
  const full = Object.assign(new Error("No space left on device"), { code: "ENOSPC" });
  vi.mocked(rename).mockRejectedValue(full);
  await expect(
    writeOverlay(inside, parseOverlay({ "tasks/echo/task.yaml": "description: New\n" }, taskFormats)),
  ).rejects.toBe(full);
  expect(await readFile(join(inside, "tasks/echo/task.yaml"), "utf8")).toBe(manifest);
  expect(await readdir(join(inside, "tasks/echo"))).toEqual(["task.yaml"]);
});

test("a failed write keeps its own error and leaves no temporary file", async () => {
  const { inside } = await workspace();
  const full = Object.assign(new Error("No space left on device"), { code: "ENOSPC" });
  vi.mocked(writeFile).mockImplementation(async (path, data, options) => {
    await actual.writeFile(path, data, options);
    throw full;
  });
  await expect(writeOverlay(inside, added("tasks/new"))).rejects.toBe(full);
  expect(await readdir(join(inside, "tasks/new"))).toEqual([]);
});
