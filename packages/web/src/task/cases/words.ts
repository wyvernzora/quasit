import type { SavedCase } from "../../cases/list.js";
import { canRun } from "../../cases/words.js";
import { counted } from "../../draft/words.js";
import type { DraftState } from "../../draft/store.js";
import { shortCommit } from "../../runs/words.js";

type Draft = Pick<DraftState, "status" | "files">;

/** What cases run against: the draft once it holds any file, else the version the server runs. */
const against = ({ files }: Pick<Draft, "files">, published: string, commit: string | undefined) =>
  files.size > 0 ? "the draft" : commit === undefined ? "the working tree" : published;

/** The line over a task's tabs while its cases are in view; it names no draft on a server that keeps none. */
export const casesNote = (draft: Draft, commit: string | undefined) =>
  "Cases are files in the task. " +
  (draft.status === "off" ? "" : "Saving or changing one goes into a draft. ") +
  ("Results below are for " + against(draft, "Published " + shortCommit(commit ?? ""), commit) + ".");

/** The label of the button that runs every case that can run. */
export function runAllLabel(cases: readonly SavedCase[]) {
  const count = cases.filter(canRun).length;
  return count === 1 ? "Run 1 case" : "Run all " + counted(count, "case");
}

/** The toast once every case has run. */
export const ranText = (
  { passed, ran }: { readonly passed: number; readonly ran: number },
  draft: Pick<Draft, "files">,
  commit: string | undefined,
) => String(passed) + " of " + counted(ran, "case") + " passed against " + against(draft, "Published", commit) + ".";
