import { expect, test, vi } from "vitest";

import { filesystemCatalog, gitCatalog, parseOverlay } from "@quasit/catalog";

import type { Workspace } from "../../src/workspace/load.js";
import { at, committed, task } from "../support/both.js";
import { formats } from "../support/workspace.js";

/** Every directory below tasks/ that a load listed, as many times as it was listed. */
const listed = vi.hoisted(() => [] as string[]);

/** `workspace` with each listing of its tasks/ tree recorded in `listed`. */
function counted(workspace: Workspace): Workspace {
  return {
    ...workspace,
    async tasks() {
      const { source, root } = await workspace.tasks();
      const list = (directory: string) => {
        listed.push(directory === root ? "tasks" : "tasks/" + directory.slice(root.length + 1));
        return source.list(directory);
      };
      return { root, source: { ...source, list } };
    },
  };
}

vi.mock("../../dist/workspace/disk.js", async original => {
  const actual = await original<typeof import("../../src/workspace/disk.js")>();
  return {
    ...actual,
    diskWorkspace: (...args: Parameters<typeof actual.diskWorkspace>) => counted(actual.diskWorkspace(...args)),
  };
});
vi.mock("../../dist/workspace/git.js", async original => {
  const actual = await original<typeof import("../../src/workspace/git.js")>();
  return {
    ...actual,
    gitWorkspace: (...args: Parameters<typeof actual.gitWorkspace>) => counted(actual.gitWorkspace(...args)),
  };
});

test.each([
  ["an overlay of a task file", {}],
  ["an overlay that also deletes cases", { "tasks/x/cases/old.json": null, "tasks/ns/y/cases/one.json": null }],
  [
    "an overlay that also deletes a task with its case",
    { "tasks/ns/y/task.yaml": null, "tasks/ns/y/task.txt": null, "tasks/ns/y/cases/one.json": null },
  ],
])("a load under %s lists each directory of tasks/ once, from a working tree and from a commit", async (_, cases) => {
  const files = { ...at("x", task), ...at("ns/y", task), "x/cases/old.json": "{}\n", "ns/y/cases/one.json": "{}\n" };
  const overlay = parseOverlay({ ...cases, "tasks/x/task.txt": "b" }, formats);
  const { root, repository, head } = await committed(files);
  const catalog = await gitCatalog(formats, repository, head);
  const once = ["tasks", "tasks/ns", "tasks/ns/y", "tasks/x"];
  for (const load of [() => filesystemCatalog(formats, root).overlaid(overlay), () => catalog.overlaid(overlay)]) {
    listed.length = 0;
    await load();
    expect(listed.sort()).toEqual(once);
  }
});
