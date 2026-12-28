import type { FilesAnswer } from "../api/client.js";

import { changes, type Files, overlaid, type Overlay, sent, type Sent } from "./overlay.js";

/** What the editor shows and may send, and why Check, Run or Save cannot be asked for, if they cannot. */
export interface EditorState {
  /** The server's files, or none when they have not been read. */
  readonly base: Files | undefined;
  readonly view: Files;
  readonly changed: Sent | undefined;
  /** Why Check and Run cannot be asked for. */
  readonly blocked: string | undefined;
  /** Why Save cannot be asked for, beyond what the server allows. */
  readonly unsaved: string | undefined;
  /** How many changes conflict with the server's files, said when there are any. */
  readonly note: string | undefined;
}

/**
 * The editor's state for the answer of `GET /files` and the changes kept here. Without the server's files nothing
 * can be compared, so a change cannot be told from a conflict and nothing may be checked, run or saved.
 */
export function editorState(files: { data?: FilesAnswer; error?: string }, overlay: Overlay): EditorState {
  const base = files.error === undefined ? files.data?.files : undefined;
  const shown = base ?? {};
  const changed = sent(shown, overlay);
  const conflicts = changes(shown, overlay).filter(([, , conflict]) => conflict).length;
  const unread = unreadText(files.error);
  const blocked = base === undefined ? unread : overlaysOff(changed, files.data);
  return {
    base,
    view: overlaid(shown, overlay),
    changed,
    blocked,
    unsaved: base === undefined ? unread : conflicts ? "Resolve the conflicting files first" : undefined,
    note: conflicts ? conflictNote(conflicts) : undefined,
  };
}

/** Why changes cannot be checked or run on a server started without overlays. */
const overlaysOff = (changed: Sent | undefined, data: FilesAnswer | undefined) =>
  changed && data?.overlays === false
    ? "The server was started without --overlays, so Check and Run work only without changes"
    : undefined;

const unreadText = (error: string | undefined) =>
  error === undefined ? "Reading the workspace's files" : "The workspace's files could not be read: " + error;

function conflictNote(conflicts: number) {
  const noun = conflicts > 1 ? "files" : "file";
  const verb = conflicts > 1 ? "match" : "matches";
  return `${String(conflicts)} changed ${noun} no longer ${verb} the server's, left out until resolved`;
}
