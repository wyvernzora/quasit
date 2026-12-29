import { expect, test } from "vitest";

import {
  addressOf,
  lineIn,
  missingFileText,
  publishedTexts,
  shownFile,
  taskFiles,
} from "../../../src/task/code/files.js";
import { taskAt } from "../../support/fake-tasks.js";

const task = { name: "helpdesk/triage", path: "tasks/helpdesk/triage" };
const published = {
  "tasks/helpdesk/triage/cases/late.json": "{}",
  "tasks/helpdesk/triage/a.md": "a",
  "tasks/helpdesk/triage/task.yaml": "y",
  "tasks/helpdesk/triage/task.ts": "t",
  "tasks/helpdesk/triage/notes/task.ts": "n",
  "tasks/helpdesk/triage/notes/task.yaml": "n",
  "tasks/helpdesk/triage-old/task.ts": "o",
};
const deployed = {
  tasks: ["tasks/helpdesk/triage", "tasks/helpdesk/triage/notes", "tasks/helpdesk/triage-old"].map(taskAt),
};
const tasks = { data: deployed, published: deployed };
const files = (draft: Record<string, string | null> = {}) =>
  taskFiles(task, { published, draft: new Map(Object.entries(draft)), tasks });
const names = (draft?: Record<string, string | null>) => files(draft).map(({ name }) => name);

test("a task's files are its implementation, its manifest, then the rest by path, without another task's", () => {
  expect(names()).toEqual(["task.ts", "task.yaml", "a.md", "cases/late.json"]);
  expect(names({ "tasks/helpdesk/triage/cases/early.json": "{}" })).toEqual([
    "task.ts",
    "task.yaml",
    "a.md",
    "cases/early.json",
    "cases/late.json",
  ]);
});

test("a task the draft adds inside the directory takes its files along, and a deleted file is not listed", () => {
  const nested = { "tasks/helpdesk/triage/cases/task.yaml": "y" };
  expect(names(nested)).toEqual(["task.ts", "task.yaml", "a.md"]);
  expect(names({ "tasks/helpdesk/triage/task.ts": null, "tasks/helpdesk/triage/task.md": "p" })).toEqual([
    "task.md",
    "task.yaml",
    "a.md",
    "cases/late.json",
  ]);
});

test("a task the draft deletes inside the directory keeps its files, though the tasks read leave it out", () => {
  const draft = new Map([
    ["tasks/helpdesk/triage/notes/task.yaml", null],
    ["tasks/helpdesk/triage/notes/task.ts", null],
  ]);
  const left = { tasks: deployed.tasks.filter(({ name }) => name !== "helpdesk/triage/notes") };
  const own = taskFiles(task, { published, draft, tasks: { data: left, published: deployed } });
  expect(own.map(({ name }) => name)).toEqual(["task.ts", "task.yaml", "a.md", "cases/late.json"]);
  // The draft no longer deletes it, and the tasks read since are of when it did.
  expect(taskFiles(task, { published, draft: new Map(), tasks: { data: left, published: deployed } })).toHaveLength(4);
  const half = new Map([["tasks/helpdesk/triage/notes/task.yaml", null]]);
  expect(taskFiles(task, { published, draft: half, tasks: { data: left, published: deployed } })).toHaveLength(4);
});

test("Published's texts are unknown until read, and none when they could not be, so the draft's still show", () => {
  expect(publishedTexts({})).toBeUndefined();
  expect(publishedTexts({ error: "invalid" })).toEqual({});
  expect(publishedTexts({ data: { files: published, overlays: true, save: true }, error: "invalid" })).toBe(published);
});

test("a file has the draft's text over Published's, which a change back to it is told by", () => {
  const [implementation, manifest] = files({ "tasks/helpdesk/triage/task.ts": "t2" });
  expect(implementation).toEqual({
    name: "task.ts",
    path: "tasks/helpdesk/triage/task.ts",
    label: "triage/task.ts",
    text: "t2",
    holds: true,
    published: "t",
  });
  expect(manifest).toMatchObject({ text: "y", holds: false, published: "y" });
  const added = files({ "tasks/helpdesk/triage/cases/new.json": "{}" }).find(({ name }) => name === "cases/new.json");
  expect(added).toMatchObject({ holds: true, published: undefined });
});

test("the address names any file but the implementation, which is shown when it names none", () => {
  const own = files();
  expect(shownFile(own, undefined)?.name).toBe("task.ts");
  expect(shownFile(own, "cases/late.json")?.name).toBe("cases/late.json");
  expect(shownFile(own, "cases/gone.json")).toBeUndefined();
  expect(addressOf(own, "task.ts")).toBeUndefined();
  expect(addressOf(own, "task.yaml")).toBe("task.yaml");
  const prompt = files({ "tasks/helpdesk/triage/task.ts": null, "tasks/helpdesk/triage/task.md": "p" });
  expect(addressOf(prompt, "task.md")).toBeUndefined();
  expect(shownFile(prompt, undefined)?.name).toBe("task.md");
});

test("a line asked for is shown in its own file only", () => {
  const manifest = shownFile(files(), "task.yaml");
  expect(lineIn(manifest, { name: "task.yaml", line: 8 })).toBe(8);
  expect(lineIn(manifest, { name: "task.ts", line: 8 })).toBeUndefined();
  expect(lineIn(manifest, undefined)).toBeUndefined();
  expect(lineIn(undefined, { name: "task.ts", line: 8 })).toBeUndefined();
});

test("a file the task does not have is said to be missing, by its name when the address has one", () => {
  expect(missingFileText(undefined)).toBe("The workspace has no task.ts or task.md for this task.");
  expect(missingFileText("cases/a.json")).toBe("The task has no file named cases/a.json.");
});
