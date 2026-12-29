import { contentOf } from "../../manifest/document.js";
import { cut } from "../../overview/bindings.js";
import { shortCommit } from "../../runs/words.js";
import { shortName } from "../../tasks/sets.js";
import type { ManifestFile } from "../manifest/file.js";

/** The callers by name, past as many as the overview shows cut to those and how many more there are. */
function callersText(callers: readonly string[]) {
  const { shown, hidden } = cut(callers, false);
  return shown.map(shortName).join(", ") + (hidden > 0 ? " and " + String(hidden) + " more" : "");
}

/** Who passes the task its input: the tasks that call it, or, when none does, where else it comes from. */
export const inputNote = (callers: readonly string[]) =>
  callers.length === 0
    ? "Workflows pass it as fixed input, and tests as typed input."
    : "Callers pass this input: " +
      callersText(callers) +
      ". A new required field fails their calls until they pass it.";

/** Who reads the task's output: the tasks that call it, or, when none does, the run alone. */
export const outputNote = (callers: readonly string[]) =>
  callers.length === 0
    ? "The run records it as the result."
    : callersText(callers) + (callers.length === 1 ? " reads" : " read") + " this result.";

/** The version whose contract is shown, and whether that is the draft's: `changed` tells its contract from Published's. */
export function contractChip(commit: string | undefined, draft: ManifestFile["draft"], changed: boolean) {
  if (draft === "changed") {
    return { drafted: true, text: changed ? "Changed in draft" : "Same as Published, in draft" };
  }
  const version = commit === undefined ? "Working tree" : "Published " + shortCommit(commit);
  return { drafted: false, text: draft === "off" ? version : version + ". Editing starts a draft." };
}

const invalidLine = (line: number) =>
  "Error, line " + String(line) + ": This line is not valid YAML. Check its indentation.";

/** Why a box's text is not saved, for what `schemaProblem` finds in it. */
export function boxError(problem: number | "empty" | "mapping") {
  if (problem === "empty") {
    return "Error: This box holds no schema. Nothing is saved until it does.";
  }
  return problem === "mapping"
    ? "Error: This is not a mapping of keys to values. Nothing is saved until it is one."
    : invalidLine(problem) + " Nothing is saved until it parses.";
}

/** What is wrong with the file: the line that keeps its `text` from being read, else why its task is `unloaded`. */
export function fileError(text: string | null, unloaded: string | undefined) {
  const { line } = contentOf(text ?? "");
  return line === undefined ? unloaded && "Error, " + unloaded : invalidLine(line);
}
