import { expect, test } from "vitest";

import { editableFile, heldGrants } from "../../../src/task/may-call/edits.js";
import type { Grant } from "../../../src/task/may-call/grants.js";

const file = { path: "tasks/a/task.yaml", text: "driver: a\n", published: undefined, draft: "empty" } as const;

test("a file can be changed once it and the draft are read, on a server that keeps one", () => {
  expect(editableFile(file)).toBe(file);
  const changed = { ...file, draft: "changed" } as const;
  expect(editableFile(changed)).toBe(changed);
  expect(editableFile({ ...file, draft: "off" })).toBeUndefined();
  expect(editableFile({ ...file, text: null })).toBeUndefined();
  expect(editableFile({ waiting: "Reading the draft…" })).toBeUndefined();
  expect(editableFile(undefined)).toBeUndefined();
});

test("a grant the file no longer has is gone before the tasks are read again, and all stay while it is not read", () => {
  const grants = ["get", "set", "moved"].map((alias): Grant => ({
    alias,
    node: { target: alias, title: alias, sub: "", icon: "conn" },
    line: "",
    uncalled: false,
  }));
  const removals = new Map([
    ["set", { text: "", target: "set" }],
    ["moved", { text: "", target: "elsewhere" }],
  ]);
  expect(heldGrants(grants, { file, removals }).map(({ alias }) => alias)).toEqual(["set"]);
  expect(heldGrants(grants, undefined)).toBe(grants);
});
