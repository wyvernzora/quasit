import { type Files, keepMine, type Overlay, remove, revert } from "./overlay.js";

interface Actions {
  readonly path: string;
  readonly base: Files;
  readonly setOverlay: (update: (overlay: Overlay) => Overlay) => void;
  readonly conflict: boolean;
  readonly declarations: string | undefined;
  readonly types: boolean;
  readonly setTypes: (types: boolean) => void;
}

/** The open file's path and actions: revert, delete, keep mine over a conflict, and show or hide its types. */
export function fileActions({ path, base, setOverlay, conflict, declarations, types, setTypes }: Actions) {
  return (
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
  );
}
