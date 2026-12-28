import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { EditorState, type Extension } from "@codemirror/state";
import { basicSetup, EditorView } from "codemirror";
import { useEffect, useRef } from "react";

import { language, type Mark, place } from "../../code/editor.js";

import { outsideState } from "./outside-state.js";

interface Props {
  readonly path: string;
  readonly text: string;
  /** The problems to mark, each at its line. */
  readonly marks: readonly Mark[];
  readonly label: string;
  readonly onChange: (text: string) => void;
}

/**
 * The editor fills the Code tab's column and scrolls on its own, in the code view's type, and stays light in either
 * scheme, as the console's other editors do, since its highlighting is drawn for a light page.
 */
const fill = EditorView.theme({
  "&": { height: "100%", fontSize: "12.5px", backgroundColor: "#fff", color: "#000", colorScheme: "light" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "19px" },
});

/**
 * The Code tab's editor, set up as the console's other editors are. Give it a new `key` for another file. A new `text`
 * from outside, such as a revert or the draft read again, replaces its state when the two differ, history included,
 * so that Undo never brings back a text the page no longer holds; the page's echo of what was typed replaces nothing.
 */
export function DraftEditor({ path, text, marks, label, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(undefined);
  const made = useRef<Extension>(undefined);
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(() => {
    if (!host.current) {
      return;
    }
    const listener = EditorView.updateListener.of(update => {
      if (update.docChanged) {
        changed.current(update.state.doc.toString());
      }
    });
    const named = EditorView.contentAttributes.of({ "aria-label": label });
    made.current = [basicSetup, language(path), lintGutter(), fill, named, listener];
    const created = new EditorView({
      parent: host.current,
      state: EditorState.create({ doc: text, extensions: made.current }),
    });
    view.current = created;
    return () => {
      created.destroy();
    };
    // Made once for its file; the effect below follows its text and its marks.
  }, []);
  const shown = JSON.stringify(marks);
  useEffect(() => {
    const current = view.current;
    if (!current || !made.current) {
      return;
    }
    const next = outsideState(current.state, text, made.current);
    if (next !== current.state) {
      current.setState(next);
    }
    current.dispatch(
      setDiagnostics(
        current.state,
        marks.map(mark => place(current, mark)),
      ),
    );
  }, [text, shown]);
  return <div ref={host} className="h-full min-h-0" />;
}
