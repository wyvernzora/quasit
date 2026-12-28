import { expect, test } from "vitest";

import { folderLabel, folderOptions, folderTree, inFolder } from "../../src/workflows/folders.js";
import type { Workflow } from "../../src/settings/document.js";

const workflow = (name: string, folder?: string): Workflow => ({
  id: name,
  name,
  task: "t",
  trigger: { source: "schedule", with: { cron: "@daily" } },
  enabled: true,
  ...(folder !== undefined && { folder }),
});

const workflows = [
  workflow("triage", "helpdesk/triage"),
  workflow("nudge", "helpdesk/follow-up"),
  workflow("digest", "reporting"),
  workflow("weekly", "reporting"),
  workflow("csat"),
];

test("the tree has every folder and prefix in use, unsorted among them, each counting its sub-folders", () => {
  expect(folderTree(workflows)).toEqual([
    { folder: "helpdesk", leaf: "helpdesk", depth: 1, count: 2 },
    { folder: "helpdesk/follow-up", leaf: "follow-up", depth: 2, count: 1 },
    { folder: "helpdesk/triage", leaf: "triage", depth: 2, count: 1 },
    { folder: "reporting", leaf: "reporting", depth: 1, count: 2 },
    { folder: "", leaf: "unsorted", depth: 1, count: 1 },
  ]);
});

test("a folder's sub-folders follow it, before a folder whose name only starts with its name", () => {
  const tree = folderTree([workflow("x", "a/b"), workflow("y", "a-b"), workflow("z", "a/c")]);
  expect(tree.map(({ folder, depth }) => [folder, depth])).toEqual([
    ["a", 1],
    ["a/b", 2],
    ["a/c", 2],
    ["a-b", 1],
  ]);
});

test("a tree of workflows in no folder is unsorted alone, and no workflows make no tree", () => {
  expect(folderTree([workflow("a"), workflow("b")])).toEqual([{ folder: "", leaf: "unsorted", depth: 1, count: 2 }]);
  expect(folderTree([])).toEqual([]);
});

test("a folder holds its sub-folders' workflows, not a folder that only starts with its name", () => {
  expect(inFolder(workflow("a", "helpdesk/triage"), "helpdesk")).toBe(true);
  expect(inFolder(workflow("a", "helpdesk-old"), "helpdesk")).toBe(false);
  expect(inFolder(workflow("a", "helpdesk"), "helpdesk/triage")).toBe(false);
  expect(inFolder(workflow("a"), "")).toBe(true);
  expect(inFolder(workflow("a", "reporting"), "")).toBe(false);
  expect(inFolder(workflow("a", "reporting"), undefined)).toBe(true);
  expect(folderLabel("")).toBe("unsorted");
  expect(folderLabel("helpdesk/triage")).toBe("helpdesk/triage");
});

test("the Folder select offers unsorted, the folders in use with their prefixes, and the folder it was opened with", () => {
  expect(folderOptions(workflows, "")).toEqual(["helpdesk", "helpdesk/follow-up", "helpdesk/triage", "reporting", ""]);
  expect(folderOptions([workflow("a", "ops/nightly")], "billing/new")).toEqual([
    "billing/new",
    "ops",
    "ops/nightly",
    "",
  ]);
  expect(folderOptions([], "")).toEqual([""]);
});

test("unsorted comes last, after a folder of that name and its sub-folders and after one that sorts later", () => {
  const tree = folderTree([workflow("a", "unsorted/x"), workflow("b"), workflow("c", "zeta")]);
  expect(tree.map(node => node.folder)).toEqual(["unsorted", "unsorted/x", "zeta", ""]);
  expect(folderOptions([workflow("a", "zeta")], "unsorted")).toEqual(["unsorted", "zeta", ""]);
});
