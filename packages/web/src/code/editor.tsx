import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { basicSetup, EditorView } from "codemirror";
import { type RefObject, useEffect, useRef } from "react";

import { editability } from "./editability.js";
import { language } from "./language.js";
import { type Mark, place } from "./marks.js";

interface Props {
  readonly path: string;
  readonly text: string;
  readonly onChange?: (text: string) => void;
  readonly marks?: readonly Mark[];
  /** A line to show, with a counter, so that asking for the same line again scrolls to it again. */
  readonly goTo?: { readonly line: number; readonly count: number } | undefined;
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
    const created = createView({ parent: host.current, path, text, changed });
    view.current = created;
    return () => {
      created.destroy();
    };
    // Made once for its file; the effects below follow its text, its marks and the line asked for.
  }, []);
  useEffect(() => {
    replaceText(view.current, text);
  }, [text]);
  useEffect(() => {
    showMarks(view.current, marks);
  }, [marks]);
  useEffect(() => {
    showLine(view.current, goTo);
  }, [goTo]);
  return <div className="code" ref={host} />;
}

/** What an editor is made with: where it goes, its file and text, and who hears of its changes. */
interface Creation {
  readonly parent: HTMLDivElement;
  readonly path: string;
  readonly text: string;
  readonly changed: RefObject<((text: string) => void) | undefined>;
}

/** The editor for a file, editable while someone hears of its changes when it is made. */
function createView({ parent, path, text, changed }: Creation) {
  const listener = EditorView.updateListener.of(update => {
    if (update.docChanged) {
      changed.current?.(update.state.doc.toString());
    }
  });
  const editable = editability(changed.current !== undefined);
  const extensions = [basicSetup, language(path), lintGutter(), editable, listener];
  return new EditorView({ parent, doc: text, extensions });
}

/** The editor's text replaced with `text` when they differ. */
function replaceText(current: EditorView | undefined, text: string) {
  if (!current || current.state.doc.toString() === text) {
    return;
  }
  current.dispatch({ changes: { from: 0, to: current.state.doc.length, insert: text } });
}

/** The marks shown in the editor's gutter and text. */
function showMarks(current: EditorView | undefined, marks: readonly Mark[]) {
  if (current) {
    current.dispatch(
      setDiagnostics(
        current.state,
        marks.map(mark => place(current, mark)),
      ),
    );
  }
}

/** The line asked for scrolled to the middle with the cursor at its start, and the focus in the editor. */
function showLine(current: EditorView | undefined, goTo: Props["goTo"]) {
  if (!current || !goTo) {
    return;
  }
  const { from } = place(current, { line: goTo.line, message: "" });
  current.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
  current.focus();
}
