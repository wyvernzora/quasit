import { overlayFile } from "@quasit/catalog";

/** The task files the server's drivers read: the manifest and the TypeScript and inference implementations. */
export const markers = ["task.yaml", "task.ts", "task.md"];

/**
 * Whether the server's overlay rule accepts a path from the workspace root: the catalog's own rule, over the task files
 * of the server's drivers, which the client names here rather than load the drivers; a test of the server package keeps
 * the list in step. A task's file or one of its saved cases is accepted.
 */
export function overlayPath(path: string) {
  return overlayFile(path, markers);
}
