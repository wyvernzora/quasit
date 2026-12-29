import { type ReactNode, useRef } from "react";

import { Reading } from "../../controls/read-failure.js";
import { useSay } from "../../controls/toast.js";
import { draftState, loadDraft, typed, useDraftState } from "../../draft/store.js";
import type { Edited } from "../../manifest/document.js";
import { useRead } from "../../reads/use-read.js";
import { publishedFiles } from "../history/commit-files.js";

import { type Change, textBefore } from "./change.js";

/** The `task.yaml` of a task as the draft has it, or else as Published has it. */
export interface ManifestFile {
  /** Its path from the workspace root. */
  readonly path: string;
  /** Its text, or `null` when the draft deletes it. */
  readonly text: string | null;
  readonly published: string | undefined;
  /** Whether the server keeps a draft, and whether that has any changes. */
  readonly draft: "off" | "empty" | "changed";
}

/** The file at `path`, or what to show while the draft or Published's files are not read. */
export function useManifestFile(path: string, commit: string | undefined): ManifestFile | { waiting: ReactNode } {
  const { data, error, reload } = useRead(() => publishedFiles(commit), commit ?? "");
  const { status, files, error: draftError } = useDraftState();
  if (status === "unread") {
    return { waiting: <Reading what="The draft" error={draftError} onRetry={() => void loadDraft()} /> };
  }
  if (data === undefined) {
    return { waiting: <Reading what="The files" error={error} onRetry={reload} /> };
  }
  const published = data[path];
  const text = files.get(path);
  return {
    path,
    text: text === undefined ? (published ?? "") : text,
    published,
    draft: status === "off" ? "off" : files.size === 0 ? "empty" : "changed",
  };
}

/** Why a panel shows no fields. */
export const refused = (why: string): ReactNode => <p className="text-ink-2">{why}</p>;

/** Writes a text of the file into the draft as text typed into it is, and says so when that starts a draft. */
export function useTypeManifest(task: string, { path, published }: ManifestFile) {
  const say = useSay();
  return (text: string) => {
    const starts = draftState().files.size === 0;
    typed(path, text, published);
    if (starts) {
      say("Started a draft. Your change to " + task + " is in it; Published is unchanged.", "draft");
    }
  };
}

/** Writes what `edit` makes of the file's `text` for the part `key`, unless it is refused or the file stays as it is. */
export function useEditManifest(task: string, file: ManifestFile, text: string) {
  const type = useTypeManifest(task, file);
  const last = useRef<Change>(undefined);
  return (key: string, edit: (text: string) => Edited): Edited => {
    const before = textBefore(last.current, key, text);
    const edited = edit(before);
    if ("text" in edited) {
      last.current = { key, before, after: edited.text };
      if (edited.text !== text) {
        type(edited.text);
      }
    }
    return edited;
  };
}
