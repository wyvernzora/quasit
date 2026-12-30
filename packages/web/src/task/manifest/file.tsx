import { type ReactNode, useRef } from "react";

import { Reading } from "../../controls/read-failure.js";
import { useSay } from "../../controls/toast.js";
import { draftState, loadDraft, typed, useDraftState } from "../../draft/store.js";
import type { Edited } from "../../manifest/document.js";
import { useRead } from "../../reads/use-read.js";
import { publishedFiles } from "../history/commit-files.js";

import { type Change, textBefore } from "./change.js";
import { manifestAt, type ManifestFile } from "./read.js";

export type { ManifestFile };

/** The file at `path`, under why Published's files could not be read, or what to show while there is none. */
export function useManifestFile(path: string, commit: string | undefined): ManifestFile | { waiting: ReactNode } {
  const { reload, ...published } = useRead(() => publishedFiles(commit), commit ?? "");
  const draft = useDraftState();
  if (draft.status === "unread") {
    return { waiting: <Reading what="The draft" error={draft.error} onRetry={() => void loadDraft()} /> };
  }
  const file = manifestAt(path, published, draft);
  const reading = <Reading what="The files" error={published.error} onRetry={reload} />;
  if (file === undefined) {
    return { waiting: reading };
  }
  return published.error === undefined ? file : { ...file, failure: reading };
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
