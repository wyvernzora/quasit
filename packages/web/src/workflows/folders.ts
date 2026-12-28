import type { Workflow } from "../settings/document.js";
import { pathOrder, shortName } from "../tasks/sets.js";

/** A workflow's folder, or "" for one filed in none, which the console calls unsorted. */
export const folderOf = (workflow: Workflow) => workflow.folder ?? "";

/** A folder as the console names it: its path, or "unsorted" for "". */
export const folderLabel = (folder: string) => folder || "unsorted";

/**
 * Whether a workflow is in a folder or one of its sub-folders. Every workflow is in all of them, `undefined`, and only
 * those filed in none are unsorted, "".
 */
export function inFolder(workflow: Workflow, folder: string | undefined) {
  if (folder === undefined) {
    return true;
  }
  const own = folderOf(workflow);
  return own === folder || own.startsWith(folder + "/");
}

/** Every folder a path names: the path and each of its prefixes; unsorted names itself. */
const prefixes = (folder: string) =>
  folder === "" ? [""] : folder.split("/").map((_, index, parts) => parts.slice(0, index + 1).join("/"));

/**
 * Folders sorted by name as the console shows them, part by part, and unsorted last, so that it never falls between a
 * folder a person named unsorted and that folder's sub-folders.
 */
const sorted = (folders: Iterable<string>) =>
  [...new Set(folders)].sort((a, b) => (a === "" || b === "" ? Number(a === "") - Number(b === "") : pathOrder(a, b)));

/** A folder of the tree: its path, its last part, how deep it sits, and how many workflows it and its sub-folders hold. */
export interface FolderNode {
  readonly folder: string;
  readonly leaf: string;
  readonly depth: number;
  readonly count: number;
}

/** The folders the workflows are filed in, every prefix of each and unsorted last when one is in none, each counted. */
export function folderTree(workflows: readonly Workflow[]): FolderNode[] {
  return sorted(workflows.flatMap(workflow => prefixes(folderOf(workflow)))).map(folder => ({
    folder,
    leaf: folder === "" ? folderLabel(folder) : shortName(folder),
    depth: folder === "" ? 1 : folder.split("/").length,
    count: workflows.filter(workflow => inFolder(workflow, folder)).length,
  }));
}

/**
 * What the Folder select offers: unsorted, every folder the workflows use and each of its prefixes, and the folder the
 * form was opened with, sorted by name.
 */
export const folderOptions = (workflows: readonly Workflow[], opened: string) =>
  sorted(["", ...workflows.flatMap(workflow => prefixes(folderOf(workflow))), opened]);
