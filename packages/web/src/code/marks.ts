import type { Diagnostic } from "@codemirror/lint";
import type { EditorView } from "codemirror";

/** A problem to show at a line, and a column on it when known, both counted from 1. */
export interface Mark {
  readonly line?: number | undefined;
  readonly column?: number | undefined;
  readonly message: string;
}

/** Where a mark lies in the document: its column on its line, or the whole line without one. */
export function place(view: EditorView, { line = 1, column, message }: Mark): Diagnostic {
  const lineAt = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
  const from = column === undefined ? lineAt.from : Math.min(lineAt.from + column - 1, lineAt.to);
  return { from, to: column === undefined ? lineAt.to : Math.min(from + 1, lineAt.to), severity: "error", message };
}
