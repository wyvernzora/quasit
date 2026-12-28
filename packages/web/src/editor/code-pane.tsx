import { useState } from "react";

import { CodeEditor, type Mark } from "../code/editor.js";

import { conflicting, edit, type Files, keepMine, type Overlay, remove, revert } from "./overlay.js";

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
      <p className="actions">
        <strong>{path}</strong>{" "}
        <button
          onClick={() => {
            setOverlay(current => revert(current, path));
          }}
        >
          Revert file
        </button>
        <button
          onClick={() => {
            setOverlay(current => remove(base, current, path));
          }}
        >
          Delete file
        </button>
        {conflict && (
          <button
            onClick={() => {
              setOverlay(current => keepMine(base, current, path));
            }}
          >
            Keep mine
          </button>
        )}
        {declarations !== undefined && (
          <button
            onClick={() => {
              setTypes(!types);
            }}
          >
            {types ? "Hide" : "Show"} types.d.ts
          </button>
        )}
      </p>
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
