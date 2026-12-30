import type { ReactNode } from "react";

import type { Files } from "../../api/client.js";
import type { DraftState } from "../../draft/store.js";
import type { PollState } from "../../reads/poll-state.js";

/** The `task.yaml` of a task as the draft has it, or else as Published has it. */
export interface ManifestFile {
  /** Its path from the workspace root. */
  readonly path: string;
  /** Its text, or `null` when the draft deletes it. */
  readonly text: string | null;
  /** Its text in Published, none when that has no such file or could not be read. */
  readonly published: string | undefined;
  /** Whether the server keeps a draft, and whether that has any changes. */
  readonly draft: "off" | "empty" | "changed";
  /** What says that Published's files could not be read, to show over the draft's text. */
  readonly failure?: ReactNode;
}

/** The file at `path`, once Published's files are read, or could not be while the draft holds a text of it. */
export function manifestAt(
  path: string,
  { data, error }: Pick<PollState<Files>, "data" | "error">,
  { status, files }: Pick<DraftState, "status" | "files">,
): ManifestFile | undefined {
  const text = files.get(path);
  if (data === undefined && (error === undefined || typeof text !== "string")) {
    return undefined;
  }
  const published = data?.[path];
  return {
    path,
    text: text === undefined ? (published ?? "") : text,
    published,
    draft: status === "off" ? "off" : files.size === 0 ? "empty" : "changed",
  };
}
