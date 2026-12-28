import { javascript } from "@codemirror/lang-javascript";
import { markdown } from "@codemirror/lang-markdown";
import { yaml } from "@codemirror/lang-yaml";
import { type Diagnostic, lintGutter, setDiagnostics } from "@codemirror/lint";
import type { Extension } from "@codemirror/state";
import { basicSetup, EditorView } from "codemirror";
import { useEffect, useRef } from "react";

import { editability } from "./editability.js";

/** A problem to show at a line, and a column on it when known, both counted from 1. */
export interface Mark {
  readonly line?: number | undefined;
  readonly column?: number | undefined;
  readonly message: string;
}

interface Props {
  readonly path: string;
  readonly text: string;
  readonly onChange?: (text: string) => void;
  readonly marks?: readonly Mark[];
  /** A line to show, with a counter, so that asking for the same line again scrolls to it again. */
  readonly goTo?: { readonly line: number; readonly count: number } | undefined;
}

/** The language of a task file, by its extension: TypeScript, YAML or Markdown. */
export function language(path: string): Extension {
  if (path.endsWith(".ts")) {
    return [javascript({ typescript: true })];
  }
  if (path.endsWith(".yaml")) {
    return [yaml()];
  }
  if (path.endsWith(".md")) {
    return [markdown()];
  }
  return [];
}

/** Where a mark lies in the document: its column on its line, or the whole line without one. */
export function place(view: EditorView, { line = 1, column, message }: Mark): Diagnostic {
  const at = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
  const from = column === undefined ? at.from : Math.min(at.from + column - 1, at.to);
  return { from, to: column === undefined ? at.to : Math.min(from + 1, at.to), severity: "error", message };
}

/** A CodeMirror editor for one file, read-only without `onChange`. Give it a new `key` for another file. */
export function CodeEditor({ path, text, onChange, marks = [], goTo }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(undefined);
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(() => {
    if (!host.current) {
      return;
    }
    const listener = EditorView.updateListener.of(update => {
      if (update.docChanged) {
        changed.current?.(update.state.doc.toString());
      }
    });
    const editable = editability(changed.current !== undefined);
    const extensions = [basicSetup, language(path), lintGutter(), editable, listener];
    const created = new EditorView({ parent: host.current, doc: text, extensions });
    view.current = created;
    return () => {
      created.destroy();
    };
    // Made once for its file; the effects below follow its text, its marks and the line asked for.
  }, []);
  useEffect(() => {
    const current = view.current;
    if (!current || current.state.doc.toString() === text) {
      return;
    }
    current.dispatch({ changes: { from: 0, to: current.state.doc.length, insert: text } });
  }, [text]);
  useEffect(() => {
    const current = view.current;
    if (current) {
      current.dispatch(
        setDiagnostics(
          current.state,
          marks.map(mark => place(current, mark)),
        ),
      );
    }
  }, [marks]);
  useEffect(() => {
    const current = view.current;
    if (!current || !goTo) {
      return;
    }
    const { from } = place(current, { line: goTo.line, message: "" });
    current.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
    current.focus();
  }, [goTo]);
  return <div className="code" ref={host} />;
}
