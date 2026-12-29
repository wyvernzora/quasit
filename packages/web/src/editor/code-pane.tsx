import { useState } from "react";

import type { CheckAnswer } from "../api/check.js";
import { CodeEditor } from "../code/editor.js";
import type { Mark } from "../code/marks.js";

import { fileActions } from "./file-actions.js";
import { conflicting, edit, type Files, type Overlay } from "./overlay.js";

interface Props {
  readonly path: string;
  readonly base: Files;
  readonly overlay: Overlay;
  /** The files as the overlay changes them. */
  readonly view: Files;
  readonly setOverlay: (update: (overlay: Overlay) => Overlay) => void;
  readonly marks: readonly Mark[];
  readonly goTo: { readonly line: number; readonly count: number } | undefined;
  /** The generated declarations of the file's task, from the last check, when it gave them. */
  readonly declarations: string | undefined;
}

/** The open file in an editor, with its own actions, and its task's generated types read-only on request. */
export function CodePane({ path, base, overlay, view, setOverlay, marks, goTo, declarations }: Props) {
  const [types, setTypes] = useState(false);
  const text = view[path];
  const entry = overlay[path];
  const conflict = entry !== undefined && conflicting(base, path, entry);
  return (
    <>
      {fileActions({ path, base, setOverlay, conflict, declarations, types, setTypes })}
      {conflict && (
        <p className="note conflict">
          The server&apos;s file changed since this change was made, or belongs to another workspace. Check, Run and
          Save leave it out until you revert it or keep yours over the server&apos;s current text.
        </p>
      )}
      {text === undefined ? (
        <p>This file is deleted in the changes kept here. Revert it to bring it back.</p>
      ) : (
        <CodeEditor
          key={path}
          path={path}
          text={text}
          onChange={changed => {
            setOverlay(current => edit(base, current, path, changed));
          }}
          marks={marks}
          goTo={goTo}
        />
      )}
      {types && declarations !== undefined && (
        <CodeEditor key={"types " + path} path="types.d.ts" text={declarations} />
      )}
    </>
  );
}

const directory = (path: string) => path.slice(0, path.lastIndexOf("/"));

type Checked = Omit<Props, "marks" | "declarations"> & { readonly checked: CheckAnswer | undefined };

/** The open file, with what the last check found in it and the types of its task's directory. */
export const checkedCodePane = ({ checked, ...pane }: Checked) => (
  <CodePane
    {...pane}
    marks={checked?.diagnostics.filter(diagnostic => diagnostic.file === pane.path) ?? []}
    declarations={checked?.types[directory(pane.path) + "/types.d.ts"]}
  />
);
