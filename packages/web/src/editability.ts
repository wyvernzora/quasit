import { EditorState } from "@codemirror/state";
import { EditorView } from "codemirror";

/**
 * Whether an editor takes changes. Read-only is set in the state as well as the view, so that no command, such as the
 * search panel's replace, can change the text of one that takes none.
 */
export const editability = (writable: boolean) => [
  EditorView.editable.of(writable),
  EditorState.readOnly.of(!writable),
];
