import type { EditorView } from "codemirror";
import { type ComponentProps, type RefObject, useEffect, useState } from "react";

/** What is selected in a text, which may have the focus. */
interface Selected {
  readonly anchor: number;
  readonly head: number;
}

/** What was selected in the plain text that an editor takes the place of, if that had the focus. */
export type SelectedRef = RefObject<Selected | undefined>;

/** An editor that is loaded when it is first shown, or nothing until it is there and where it cannot be loaded. */
export function lazyEditor<Editor>(load: () => Promise<Editor>) {
  let loaded: Editor | undefined;
  return function useEditor() {
    const [editor, setEditor] = useState(() => loaded);
    useEffect(() => {
      void load().then(
        given => {
          loaded = given;
          setEditor(() => given);
        },
        () => undefined,
      );
    }, []);
    return editor;
  };
}

/** The text as the browser has it edited, for as long as the editor is not there. */
export function PlainText({ selected, ...props }: ComponentProps<"textarea"> & { readonly selected: SelectedRef }) {
  return (
    <textarea
      // Its cleanup runs before the text is taken away, and so while it still has the focus.
      ref={box => () => {
        const hasFocus = box !== null && box === document.activeElement;
        selected.current = hasFocus ? { anchor: box.selectionStart, head: box.selectionEnd } : undefined;
      }}
      autoComplete="off"
      spellCheck={false}
      {...props}
    />
  );
}

/** Goes on in an editor where the plain text before it was left. */
export function takeOver(view: EditorView, { current }: SelectedRef) {
  if (current) {
    view.focus();
    view.dispatch({ selection: current, scrollIntoView: true });
  }
}
