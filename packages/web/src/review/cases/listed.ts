import { type SavedCase, savedCases } from "../../cases/list.js";
import type { CaseResult } from "../../cases/results.js";
import { canRun, type DraftMark } from "../../cases/words.js";
import { deletesTask, ownerCounts } from "../../draft/overlay.js";
import type { FileSources } from "../../task/code/files.js";
import { owningPaths } from "../../tasks/drafted.js";

/** A saved case with its last result as it stands now, and what the draft makes of its file. */
export interface ReviewCase {
  readonly saved: SavedCase;
  readonly result: CaseResult;
  readonly mark: DraftMark;
}

/** The saved cases of each task that owns a changed file, without a task the draft deletes, in the order they run. */
export const changedTasksCases = (sources: FileSources): SavedCase[] =>
  [...ownerCounts(sources.draft, owningPaths(sources.tasks)).keys()]
    .filter(directory => !deletesTask(sources.draft, directory))
    .flatMap(directory => savedCases(directory, sources))
    .sort((a, b) => (a.path < b.path ? -1 : 1));

/** The cases that can run, which alone are counted. */
export const runnable = (cases: readonly ReviewCase[]) => cases.filter(({ saved }) => canRun(saved));

/** Whether a case's current result is a failure, which the Publish panel warns of. */
export const anyFails = (cases: readonly ReviewCase[]) => cases.some(({ result }) => result.status === "failed");
