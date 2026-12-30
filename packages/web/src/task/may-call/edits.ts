import { useMemo } from "react";

import type { Edited } from "../../manifest/document.js";
import { grantRemovals } from "../../manifest/grants.js";
import type { ManifestFile, useManifestFile } from "../manifest/file.js";

type FileRead = ReturnType<typeof useManifestFile> | undefined;

/** A `task.yaml` whose grants can be removed, and the file without each of them, by alias. */
export interface GrantEdits {
  readonly file: ManifestFile;
  readonly removals: ReadonlyMap<string, Edited>;
}

/** The file once its grants can be changed: none of a task whose files are not listed or read, or without a draft. */
export const editableFile = (file: FileRead) =>
  file === undefined || "waiting" in file || file.failure || file.draft === "off" || file.text === null
    ? undefined
    : file;

/** What can be done to the grants in a file, or nothing when it cannot be changed or read. */
export function useGrantEdits(read: FileRead): GrantEdits | undefined {
  const file = editableFile(read);
  const text = file?.text ?? undefined;
  const removals = useMemo(() => (text === undefined ? undefined : grantRemovals(text)), [text]);
  return file && removals && { file, removals };
}
