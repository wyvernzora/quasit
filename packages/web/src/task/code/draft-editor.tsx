import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { EditorState, type Extension } from "@codemirror/state";
import { basicSetup, EditorView } from "codemirror";
import { useEffect, useRef } from "react";

import { language } from "../../code/language.js";
import { type Mark, place } from "../../code/marks.js";

import { outsideState } from "./outside-state.js";

interface Props {
  readonly path: string;
  readonly text: string;
  /** The problems to mark, each at its line. */
  readonly marks: readonly Mark[];
  readonly label: string;
  /** The line to show, which `onShown` hears of once it is, so that asking for it again shows it again. */
  readonly goTo: number | undefined;
  readonly onShown: () => void;
  readonly onChange: (text: string) => void;
}

/**
 * The editor fills the Code tab's column and scrolls on its own, in the code view's type, and stays light in either
 * scheme, since its highlighting is drawn for a light page.
 */
const fill = EditorView.theme({
  "&": { height: "100%", fontSize: "12.5px", backgroundColor: "#fff", color: "#000", colorScheme: "light" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "19px" },
  // The library draws these two marks with `data:` images, which the page's security policy blocks.
  ".cm-lintRange-error": {
    backgroundImage: "none",
    textDecoration: "underline wavy var(--bad)",
    textDecorationSkipInk: "none",
  },
  ".cm-lint-marker-error": {
    content: "normal",
    background: "radial-gradient(circle closest-side, var(--bad) 65%, transparent 70%)",
  },
});

/**
 * The Code tab's editor. Give it a new `key` for another file. A new `text`
 * from outside, such as a revert or the draft read again, replaces its state when the two differ, history included,
 * so that Undo never brings back a text the page no longer holds; the page's echo of what was typed replaces nothing.
 */
export function DraftEditor({ path, text, marks, label, goTo, onShown, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(undefined);
  const extensions = useRef<Extension>(undefined);
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(() => {
    if (!host.current) {
      return;
    }
    extensions.current = editorExtensions({ path, label, changed });
    const created = new EditorView({
      parent: host.current,
      state: EditorState.create({ doc: text, extensions: extensions.current }),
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
    if (!current || !extensions.current) {
      return;
    }
    followText({ view: current, text, marks, extensions: extensions.current });
  }, [text, shown]);
  useEffect(() => {
    if (view.current && goTo !== undefined) {
      showLine(view.current, goTo);
      onShown();
    }
  }, [goTo]);
  return <div ref={host} className="h-full min-h-0" />;
}

interface Setup {
  readonly path: string;
  readonly label: string;
  readonly changed: { readonly current: (text: string) => void };
}

function editorExtensions({ path, label, changed }: Setup) {
  const listener = EditorView.updateListener.of(update => {
    if (update.docChanged) {
      changed.current(update.state.doc.toString());
    }
  });
  const named = EditorView.contentAttributes.of({ "aria-label": label });
  return [basicSetup, language(path), lintGutter(), fill, named, listener];
}

/** The line scrolled to the middle with the cursor at its start, and the focus in the editor. */
function showLine(view: EditorView, line: number) {
  const { from } = place(view, { line, message: "" });
  view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
  view.focus();
}

interface Followed {
  readonly view: EditorView;
  readonly text: string;
  readonly marks: readonly Mark[];
  readonly extensions: Extension;
}

function followText({ view, text, marks, extensions }: Followed) {
  const next = outsideState(view.state, text, extensions);
  if (next !== view.state) {
    view.setState(next);
  }
  view.dispatch(
    setDiagnostics(
      view.state,
      marks.map(mark => place(view, mark)),
    ),
  );
}
