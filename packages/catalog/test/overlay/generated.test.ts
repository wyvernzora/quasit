import { rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { filesystemCatalog, gitCatalog, gitRepository, parseOverlay, type WorkspaceSnapshot } from "@quasit/catalog";

import { commit, init, scratch } from "../../../../test/git-fixture.js";
import { write } from "../support/both.js";
import { code, formats, metadata, note } from "../support/workspace.js";

/** A small seeded generator (mulberry32), so every run draws the same cases. */
function generator(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const chance = (probability: number) => next() < probability;
  return { pick, chance, count: (most: number) => 1 + Math.floor(next() * most) };
}

type Random = ReturnType<typeof generator>;
const implementations = ["task.txt", "task.note"];
const markers = ["task.yaml", ...implementations];

/** A random workspace: nested namespaces, tasks below tasks, cases and READMEs at several levels, broken tasks. */
function base({ pick, chance, count }: Random) {
  const files: Record<string, string> = {};
  const tasks: string[] = [];
  const directory = (root: string, letters: readonly string[]) =>
    root + "/" + Array.from({ length: count(3) }, () => pick(letters)).join("/");
  const add = (task: string) => {
    tasks.push(task);
    if (chance(0.3)) {
      Object.assign(files, { [task + "/task.yaml"]: note, [task + "/task.note"]: "note " + task });
    } else {
      Object.assign(files, { [task + "/task.yaml"]: metadata, [task + "/task.txt"]: code + " // " + task });
    }
    if (chance(0.25)) {
      files[task + "/README.md"] = "notes";
    }
    if (chance(0.25)) {
      files[task + "/cases/one.json"] = "{}";
    }
    if (chance(0.15)) {
      files[task + "/cases/t/task.yaml"] = "driver: [";
    }
  };
  // A task no change touches keeps tasks/ in every commit: an overlay leaves the root even when it deletes the rest.
  Object.assign(files, { "tasks/keep/task.yaml": metadata, "tasks/keep/task.txt": code });
  for (let index = count(4); index > 0; index--) {
    add(directory("tasks", ["a", "b", "c"]));
  }
  for (const task of [...tasks]) {
    const namespace = task.slice(0, task.lastIndexOf("/"));
    if (namespace.includes("/") && chance(0.2)) {
      files[namespace + "/README.md"] = "notes";
    }
  }
  // A broken task, and a directory that holds nothing to load: either refuses an ordinary load.
  if (chance(0.1)) {
    const broken = directory("tasks", ["d"]);
    tasks.push(broken);
    files[broken + "/task.yaml"] = metadata;
  }
  const bare = chance(0.3) ? [directory("tasks", ["a", "r"])] : [];
  for (const path of bare) {
    files[path + "/README.md"] = "notes";
  }
  return { files, tasks, bare };
}

/** A random overlay over `files`: delete a task, one file or a missing file; replace, add or change a format. */
function changes({ pick, chance, count }: Random, { files, tasks, bare }: ReturnType<typeof base>) {
  const overlay: Record<string, string | null> = {};
  const directories = [...new Set(Object.keys(files).map(path => path.slice(0, path.lastIndexOf("/"))))].filter(
    path => !path.includes("/cases"),
  );
  for (let index = count(3); index > 0; index--) {
    const task = pick(tasks);
    const held = markers.filter(file => files[task + "/" + file] !== undefined);
    const kind = pick(["all", "one", "missing", "replace", "add", "format"] as const);
    if (kind === "all") {
      for (const file of markers) {
        overlay[task + "/" + file] = null;
      }
    } else if (kind === "one") {
      overlay[task + "/" + pick(held)] = null;
    } else if (kind === "missing") {
      const place = bare.length && chance(0.5) ? pick(bare) : chance(0.7) ? pick(directories) : "tasks/a/n";
      const absent = markers.filter(file => files[place + "/" + file] === undefined);
      if (absent.length) {
        overlay[place + "/" + pick(absent)] = null;
      }
    } else if (kind === "replace") {
      overlay[task + "/" + pick(held)] = code + " // changed";
    } else if (kind === "add") {
      const fresh = "tasks/" + pick(["a", "n"]) + "/" + pick(["m", "b"]);
      Object.assign(overlay, { [fresh + "/task.yaml"]: metadata, [fresh + "/task.txt"]: code });
    } else {
      Object.assign(overlay, { [task + "/task.txt"]: null, [task + "/task.yaml"]: note, [task + "/task.note"]: code });
    }
  }
  return overlay;
}

/**
 * The files of a commit holding the changes. The one exception to writing them as they are: where the changes delete
 * all of a task's files, its other files and its `cases/` go too, as an overlay removes them with the task.
 */
function applied(files: Record<string, string>, overlay: Record<string, string | null>) {
  const result: Record<string, string> = { ...files };
  for (const [path, text] of Object.entries(overlay)) {
    if (text === null) {
      Reflect.deleteProperty(result, path);
    } else {
      result[path] = text;
    }
  }
  const holds = (record: Record<string, string>, directory: string) =>
    markers.some(file => record[directory + "/" + file] !== undefined);
  const directories = new Set(Object.keys(files).map(path => path.slice(0, path.lastIndexOf("/"))));
  for (const directory of directories) {
    if (!holds(files, directory) || holds(result, directory)) {
      continue;
    }
    for (const path of Object.keys(result)) {
      const rest = path.slice(directory.length + 1);
      if (path.startsWith(directory + "/") && (!rest.includes("/") || rest.startsWith("cases/"))) {
        Reflect.deleteProperty(result, path);
      }
    }
  }
  return result;
}

const summary = async (load: () => Promise<WorkspaceSnapshot>) => {
  try {
    const { tasks } = await load();
    return [...tasks].map(([name, task]) => [name, task.revision]).sort();
  } catch {
    return "refused";
  }
};

it("loads every generated overlay as a commit holding its changes, from either reader", async () => {
  const random = generator(20261222);
  const root = await scratch();
  init(root);
  const repository = await gitRepository(root);
  const reset = async (files: Record<string, string>) => {
    await rm(join(root, "tasks"), { recursive: true, force: true });
    await write(root, files);
    return commit(root);
  };
  let refused = 0;
  for (let index = 0; index < 80; index++) {
    const workspace = base(random);
    const { files } = workspace;
    const overlay = changes(random, workspace);
    const head = await reset(files);
    const parsed = parseOverlay(overlay, formats);
    const disk = await summary(() => filesystemCatalog(formats, root).overlaid(parsed));
    // A commit catalog loads its base first, so it can apply an overlay only to a commit that loads.
    const catalog = await gitCatalog(formats, repository, head).catch(() => undefined);
    const fromCommit = catalog && (await summary(() => catalog.overlaid(parsed)));
    const expected = await summary(async () =>
      (await gitCatalog(formats, repository, await reset(applied(files, overlay)))).snapshot(),
    );
    const at = JSON.stringify({ index, files: Object.keys(files), overlay });
    expect(disk, at).toEqual(expected);
    if (fromCommit !== undefined) {
      expect(fromCommit, at).toEqual(expected);
    }
    if (expected === "refused") {
      refused++;
    }
  }
  // Both outcomes occur often enough for the comparison to mean something.
  expect(refused).toBeGreaterThan(10);
  expect(refused).toBeLessThan(70);
}, 120_000);
