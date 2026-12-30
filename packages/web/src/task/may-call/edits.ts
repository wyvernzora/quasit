import { useMemo } from "react";

import { grantRemovals, type Removal } from "../../manifest/grants.js";
import type { ManifestFile, useManifestFile } from "../manifest/file.js";

import type { Grant } from "./grants.js";

type FileRead = ReturnType<typeof useManifestFile> | undefined;

/** A `task.yaml` whose grants can be removed, and the file without each of them, by alias. */
export interface GrantEdits {
  readonly file: ManifestFile;
  readonly removals: ReadonlyMap<string, Removal>;
}

/** The file once it can be changed: none of a task whose files are not listed, before it is read, or without a draft. */
export const editableFile = (file: FileRead) =>
  file === undefined || "waiting" in file || file.draft === "off" || file.text === null ? undefined : file;

/** What can be done to the grants in a file, or nothing when it cannot be changed or read. */
export function useGrantEdits(read: FileRead): GrantEdits | undefined {
  const file = editableFile(read);
  const text = file?.text ?? undefined;
  const removals = useMemo(() => (text === undefined ? undefined : grantRemovals(text)), [text]);
  return file && removals && { file, removals };
}

/** The grants the file still has, alias and target: the list of tasks is read again only once the draft is stored. */
export const heldGrants = (grants: readonly Grant[], edits: GrantEdits | undefined) =>
  edits === undefined ? grants : grants.filter(({ alias, node }) => edits.removals.get(alias)?.target === node.target);
