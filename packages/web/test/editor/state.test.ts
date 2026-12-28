import { expect, test } from "vitest";

import { editorState } from "../../src/editor/state.js";
import { remove } from "../../src/editor/overlay.js";

const files = { "tasks/a/task.yaml": "a: 1\n", "tasks/a/task.ts": "export default 1;\n" };
const answer = { files, overlays: true, save: true };
const deleted = remove(files, {}, "tasks/a/task.ts");

test("without the server's files nothing is sent, and Check, Run and Save say why", () => {
  for (const [state, reason] of [
    [{}, "Reading the workspace's files"],
    [{ error: "500 internal" }, "The workspace's files could not be read: 500 internal"],
    // A later failure leaves the earlier answer in place, which may no longer be what the server holds.
    [{ data: answer, error: "500 internal" }, "The workspace's files could not be read: 500 internal"],
  ] as const) {
    const got = editorState(state, deleted);
    expect([got.base, got.changed, got.blocked, got.unsaved]).toEqual([undefined, undefined, reason, reason]);
  }
});

test("with the server's files the changes are sent, and a conflict holds back Save and is noted", () => {
  expect(editorState({ data: answer }, deleted)).toMatchObject({
    changed: { "tasks/a/task.ts": null },
    blocked: undefined,
    unsaved: undefined,
    note: undefined,
  });
  const moved = { ...answer, files: { ...files, "tasks/a/task.ts": "export default 2;\n" } };
  expect(editorState({ data: moved }, deleted)).toMatchObject({
    changed: undefined,
    unsaved: "Resolve the conflicting files first",
    note: "1 changed file no longer matches the server's, left out until resolved",
  });
  expect(editorState({ data: { ...answer, overlays: false } }, deleted).blocked).toBe(
    "The server was started without --overlays, so Check and Run work only without changes",
  );
});
