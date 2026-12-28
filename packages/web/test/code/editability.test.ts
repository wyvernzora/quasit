import { EditorState } from "@codemirror/state";
import { expect, test } from "vitest";

import { editability } from "../../src/code/editability.js";

test("an editor that takes no changes is read-only in its state, where commands such as replace look", () => {
  expect(EditorState.create({ doc: "x", extensions: editability(false) }).readOnly).toBe(true);
  expect(EditorState.create({ doc: "x", extensions: editability(true) }).readOnly).toBe(false);
});
