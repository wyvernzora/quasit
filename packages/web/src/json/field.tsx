import { useRef } from "react";

import { lazyEditor, PlainText, type SelectedRef } from "../code/plain-text.js";
import { cn } from "../components/ui/utils.js";
import { control, invalid } from "../controls/form.js";
import { inTextArea } from "../task/fields/text.js";

import type { EditorProps } from "./editor.js";

const useEditor = lazyEditor(async () => (await import("./editor.js")).JsonEditor);

/**
 * A field for a JSON text, which it hands on as typed, whatever is wrong with it: a plain one until the editor is
 * there. Whoever draws it draws its visible label and its error.
 */
export function JsonField(props: Omit<EditorProps, "selected">) {
  const { name, label, error, onChange } = props;
  const Editor = useEditor();
  const selected: SelectedRef = useRef(undefined);
  const text = inTextArea(props.text);
  if (Editor) {
    return <Editor {...props} {...{ text, selected }} />;
  }
  return (
    <PlainText
      {...invalid(name, error)}
      selected={selected}
      aria-label={label}
      rows={Math.min(Math.max(text.split("\n").length, 2), 24)}
      className={cn(control, "resize-y font-mono text-[12.5px] leading-[19px]")}
      value={text}
      onChange={({ target }) => {
        onChange(target.value);
      }}
    />
  );
}
