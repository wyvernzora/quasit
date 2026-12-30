import type { ManifestFile } from "../manifest/file.js";

type Written = Pick<ManifestFile, "text" | "published">;

/**
 * The toast once the grants in `files`, the `task.yaml` of each of `tasks`, were changed: `changed`, unless every file
 * is Published's again and so left the draft.
 */
export const grantsToast = (files: readonly Written[], tasks: string, changed: string) =>
  files.every(({ text, published }) => text === published)
    ? "The grants of " + tasks + " are as published again."
    : changed;
