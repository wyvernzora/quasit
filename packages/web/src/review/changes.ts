import type { DraftFiles } from "../draft/server.js";
import type { Files } from "../editor/overlay.js";
import type { FileChange } from "../task/history/file-changes.js";

import type { Owned } from "./owners.js";

/**
 * What publishing would change in each changed path: the deployed commit's text, `deployed`, against the draft's, since
 * a publish writes the draft's files over the deployed commit whatever commit the draft was made on.
 */
export const reviewChanges = (owned: readonly Owned[], files: DraftFiles, deployed: Files): FileChange[] =>
  owned.map(({ path, label }) => {
    const after = files.get(path) ?? undefined;
    const before = Object.hasOwn(deployed, path) ? deployed[path] : undefined;
    return { label, name: path, ...(before !== undefined && { before }), ...(after !== undefined && { after }) };
  });

/** The line over the differences: every file, or the one chosen. */
export function showingText(count: number, chosen: string | undefined) {
  if (chosen !== undefined) {
    return "Showing " + chosen + ". Choose it again to show all files.";
  }
  return count === 1 ? "Showing 1 file." : "Showing all " + String(count) + " files.";
}
