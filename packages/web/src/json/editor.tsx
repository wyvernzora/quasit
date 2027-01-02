import { json } from "@codemirror/lang-json";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { lintGutter } from "@codemirror/lint";
import { EditorState, StateEffect } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { basicSetup, EditorView } from "codemirror";
import { type RefObject, useLayoutEffect, useMemo, useRef } from "react";

import { type SelectedRef, takeOver } from "../code/plain-text.js";
import { cn } from "../components/ui/utils.js";
import { invalid } from "../controls/form.js";
import { editorTheme, highlighting } from "../task/code/editor-theme.js";
import { outsideState } from "../task/code/outside-state.js";

import { jsonHelp } from "./help.js";
import { type Schema, servedSchema } from "./served-schema.js";

/** What a field is beside the Code tab's editor: as tall as its text up to a limit, with lines that wrap. */
const size = EditorView.theme({
  "&": { height: "auto", maxHeight: "min(460px, 60svh)", borderRadius: "5px" },
  "&.cm-focused": { outline: "none" },
  // Nobody types in the other fields of a page.
  "&:not(.cm-focused) .cm-activeLine, &:not(.cm-focused) .cm-activeLineGutter": { backgroundColor: "transparent" },
  ".cm-content, .cm-gutter": { minHeight: "46px" },
  ".cm-tooltip": { maxWidth: "min(420px, calc(100vw - 16px))", overflowWrap: "anywhere" },
  "@media (pointer: coarse)": { ".cm-tooltip-autocomplete.cm-tooltip > ul > li": { padding: "6px" } },
  ".cm-tooltip-hover > div": { padding: "4px 8px", whiteSpace: "pre-wrap" },
});

const names = syntaxHighlighting(HighlightStyle.define([{ tag: tags.propertyName, color: "var(--json-key)" }]));

/** Tab always goes to the next control, also after Escape has left the text, which it does once nothing is open in it. */
const keys = keymap.of([
  {
    key: "Escape",
    run: ({ dom }) => {
      dom.parentElement?.querySelector<HTMLElement>(":scope > [data-after]")?.focus();
      return true;
    },
  },
]);

/** What the page does on this key is not for the text, which would get a line from it. */
const ownKeys = keymap.of([{ key: "Mod-Enter", run: () => true }]);

const fixed = [
  ...[ownKeys, basicSetup, keys, json(), lintGutter(), EditorView.lineWrapping],
  ...[size, editorTheme, names, highlighting],
];

export interface EditorProps {
  /** The field's key, which the IDs of its text and its error come from. */
  readonly name: string;
  readonly label: string;
  /** Each line end as `\n`. */
  readonly text: string;
  readonly schema: Schema | undefined;
  /** Whether the text gives only some of what the schema asks for. */
  readonly isPartial?: boolean | undefined;
  /** Why the page or the server refuses it, which whoever draws the field tells under it. */
  readonly error: string | undefined;
  readonly selected: SelectedRef;
  readonly onChange: (text: string) => void;
}

/** A JSON text in the Code tab's editor, with what its schema tells. */
export function JsonEditor({ selected, text, error, ...props }: EditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(undefined);
  const extensions = useExtensions({ ...props, error }, host);
  useLayoutEffect(() => {
    if (!host.current) {
      return;
    }
    const created = new EditorView({ state: EditorState.create({ doc: text, extensions }) });
    host.current.prepend(created.dom);
    view.current = created;
    takeOver(created, selected);
    return () => {
      created.destroy();
    };
    // Made once; the effects below follow what it is given.
  }, []);
  useLayoutEffect(() => {
    view.current?.dispatch({ effects: StateEffect.reconfigure.of(extensions) });
  }, [extensions]);
  // Before anybody can type again, or what was typed meanwhile would be taken for a text from outside.
  useLayoutEffect(() => {
    const next = view.current && outsideState(view.current.state, text, extensions);
    if (next && next !== view.current?.state) {
      view.current?.setState(next);
    }
  }, [text]);
  return (
    <div
      ref={host}
      className={cn(
        "relative min-w-0 rounded-md border border-input focus-within:outline-2 focus-within:outline-ring",
        error !== undefined && "border-2 border-bad",
      )}
    >
      <span data-after tabIndex={-1} className="sr-only" />
    </div>
  );
}

/** What the editor is made of, the same until something that it is given changes. */
function useExtensions(props: Omit<EditorProps, "selected" | "text">, host: RefObject<HTMLElement | null>) {
  const { name, label, schema = {}, isPartial, error, onChange } = props;
  const changed = useRef(onChange);
  changed.current = onChange;
  const help = useMemo(() => jsonHelp(servedSchema(schema, isPartial)), [JSON.stringify(schema), isPartial]);
  return useMemo(() => {
    const aria = Object.entries({ "aria-label": label, ...invalid(name, error) });
    return [
      ...[fixed, help],
      // The browser disables only its own controls with the fields around them.
      EditorState.changeFilter.of(() => !host.current?.closest("fieldset:disabled")),
      EditorView.contentAttributes.of(Object.fromEntries(aria.map(([key, value]) => [key, String(value)]))),
      EditorView.updateListener.of(({ docChanged, state }) => {
        if (docChanged) {
          changed.current(state.doc.toString());
        }
      }),
    ];
  }, [help, name, label, error]);
}
