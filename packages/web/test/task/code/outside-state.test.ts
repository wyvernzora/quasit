import { EditorState, StateField } from "@codemirror/state";
import { minimalSetup } from "codemirror";
import { expect, test } from "vitest";

import { outsideState } from "../../../src/task/code/outside-state.js";

/** The edits a state has been through, kept as the editor's history is: in a field that a new state starts afresh. */
const edits = StateField.define<number>({
  create: () => 0,
  update: (count, transaction) => count + (transaction.docChanged ? 1 : 0),
});
const extensions = [minimalSetup, edits];
const draft = "line one\nline two\nline three";

test("a text from outside makes a new state, so nothing typed before it is left to undo", () => {
  const typed = EditorState.create({ doc: draft, extensions }).update({ changes: { from: 8, to: 17 } }).state;
  expect(typed.field(edits)).toBe(1);
  const published = outsideState(typed, "published\ntext", extensions);
  expect(published.doc.toString()).toBe("published\ntext");
  expect(published.field(edits)).toBe(0);
});

test("the page's echo of what was typed keeps the state, its history and its cursor", () => {
  const start = EditorState.create({ doc: draft, extensions });
  const typed = start.update({ changes: { from: 8, to: 17 }, selection: { anchor: 8 } }).state;
  expect(outsideState(typed, typed.doc.toString(), extensions)).toBe(typed);
});
