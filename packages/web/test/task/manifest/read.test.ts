import { expect, test } from "vitest";

import { manifestAt } from "../../../src/task/manifest/read.js";

const path = "tasks/a/task.yaml";
const draft = (...files: [string, string | null][]) => ({ status: "read" as const, files: new Map(files) });
const data = { [path]: "published" };

test("the file is the draft's where that holds it, and else Published's", () => {
  expect(manifestAt(path, { data }, draft())).toEqual({
    ...{ path, text: "published", published: "published", draft: "empty" },
  });
  expect(manifestAt(path, { data }, draft([path, "drafted"]))).toMatchObject({ text: "drafted", draft: "changed" });
  expect(manifestAt(path, { data }, draft([path, null]))).toMatchObject({ text: null });
  expect(manifestAt(path, { data: {} }, { ...draft(), status: "off" })).toMatchObject({ text: "", draft: "off" });
});

test("once Published's files could not be read, there is a file only where the draft holds its text", () => {
  const error = "invalid";
  expect(manifestAt(path, { error }, draft([path, "drafted"]))).toEqual({
    ...{ path, text: "drafted", published: undefined, draft: "changed" },
  });
  expect(manifestAt(path, { error }, draft(["tasks/b/task.yaml", "drafted"]))).toBeUndefined();
  expect(manifestAt(path, { error }, draft([path, null]))).toBeUndefined();
});

test("there is no file while Published's are read, also where the draft holds it", () => {
  expect(manifestAt(path, {}, draft([path, "drafted"]))).toBeUndefined();
});
