import { expect, test } from "vitest";

import { editableFile } from "../../../src/task/may-call/edits.js";

const file = { path: "tasks/a/task.yaml", text: "driver: a\n", published: undefined, draft: "empty" } as const;

test("a file can be changed once it and the draft are read, on a server that keeps one", () => {
  expect(editableFile(file)).toBe(file);
  const changed = { ...file, draft: "changed" } as const;
  expect(editableFile(changed)).toBe(changed);
  expect(editableFile({ ...file, draft: "off" })).toBeUndefined();
  expect(editableFile({ ...file, text: null })).toBeUndefined();
  expect(editableFile({ waiting: "Reading the draft…" })).toBeUndefined();
  expect(editableFile({ ...changed, failure: "The files could not be read" })).toBeUndefined();
  expect(editableFile(undefined)).toBeUndefined();
});
