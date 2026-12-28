import { EditorState, type Extension } from "@codemirror/state";

/**
 * The state an editor holding `state` takes for `text` given from outside, such as a revert or the draft read again: the
 * one it holds when that already holds the text, as the page's echo of what was typed does, else a new one with
 * `extensions`, whose history starts empty, so that Undo never brings back a text the page no longer holds.
 */
export const outsideState = (state: EditorState, text: string, extensions: Extension) =>
  state.doc.toString() === text ? state : EditorState.create({ doc: text, extensions });
