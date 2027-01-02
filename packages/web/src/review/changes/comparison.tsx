import { getChunks, unifiedMergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { basicSetup, EditorView } from "codemirror";
import { useEffect, useMemo, useRef, useState } from "react";

import { language } from "../../code/language.js";
import { ConsoleButton } from "../../controls/button.js";
import { Help } from "../../controls/panel.js";
import { editorTheme, highlighting } from "../../task/code/editor-theme.js";

interface Compared {
  readonly before: string;
  readonly after: string;
  /** Its ending says what language both are in. */
  readonly path: string;
  readonly label: string;
}

const sign = { position: "absolute", left: "6px", fontWeight: "bold" };

/** What is added and removed, each with its sign, over the theme of the editor. */
const comparisonTheme = EditorView.theme({
  "&": { height: "auto", maxHeight: "480px", border: "1px solid var(--hairline)", borderRadius: "6px" },
  ".cm-line, .cm-deletedLine": { position: "relative", paddingLeft: "20px" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "transparent", color: "inherit" },
  // The library shows every gutter with `!important`.
  ".cm-foldGutter": { display: "none !important" },
  "&.cm-merge-b .cm-changedLine": { backgroundColor: "var(--diff-add)" },
  "&.cm-merge-b .cm-changedLine::before": { ...sign, content: '"+"', color: "var(--ok)" },
  "&.cm-merge-b .cm-changedText": { background: "var(--diff-add-strong)" },
  ".cm-deletedChunk": { paddingLeft: "0", backgroundColor: "var(--diff-del)" },
  ".cm-deletedLine::before": { ...sign, content: '"−"', color: "var(--bad)" },
  "&.cm-merge-b .cm-deletedChunk .cm-deletedText": { background: "var(--diff-del-strong)" },
  ".cm-collapsedLines": { background: "var(--muted)", color: "var(--ink-2)" },
  // The console's font has no glyph for the library's mark.
  ".cm-collapsedLines::before, .cm-collapsedLines::after": { content: '"…"' },
});

/** A text of up to so many lines is shown whole. */
const fewLines = 10;
/** Three lines stay after a change, so that fewer than so many are left to fold in such a text. */
const leastFolded = fewLines - 2;

/** The editor's state for what the library finds changed, the equal lines folded but for a few around each change, or `whole`. */
export const comparedState = ({ before, after, path, label }: Compared, whole = false) =>
  EditorState.create({
    doc: after,
    extensions: [
      unifiedMergeView({
        // Split into lines as `doc` is.
        original: EditorState.create({ doc: before }).doc,
        // With its own limit of 500 the library takes all between two edits far apart as changed.
        diffConfig: { scanLimit: 20_000, timeout: 100 },
        mergeControls: false,
        gutter: false,
        ...(!whole && { collapseUnchanged: { minSize: leastFolded } }),
      }),
      [basicSetup, language(path), comparisonTheme, editorTheme, highlighting],
      // Not editable, so that a phone shows no keyboard; the focus is for scrolling it with the keys.
      [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping],
      EditorView.contentAttributes.of({ "aria-label": label, tabindex: "0" }),
    ],
  });

/**
 * Two texts as one, with the lines that change marked. The library unfolds lines only for a pointer, so a button shows all
 * of them.
 */
export function Comparison({ before, after, path, label }: Compared) {
  const host = useRef<HTMLDivElement>(null);
  const [isWhole, setIsWhole] = useState(false);
  const state = useMemo(
    () => comparedState({ before, after, path, label }, isWhole),
    [before, after, path, label, isWhole],
  );
  useEffect(() => {
    if (!host.current) {
      return;
    }
    const view = new EditorView({ parent: host.current, state });
    return () => {
      view.destroy();
    };
  }, [state]);
  return getChunks(state)?.chunks.length === 0 ? (
    <Help>Both versions read the same. They differ only in line ends or in how a value is written.</Help>
  ) : (
    <>
      <div ref={host} className="min-w-0" />
      {state.doc.lines > fewLines && (
        <ConsoleButton
          small
          className="self-start"
          aria-label={(isWhole ? "Show only the changes of " : "Show all lines of ") + label}
          onClick={() => {
            setIsWhole(!isWhole);
          }}
        >
          {isWhole ? "Show only the changes" : "Show all lines"}
        </ConsoleButton>
      )}
    </>
  );
}
