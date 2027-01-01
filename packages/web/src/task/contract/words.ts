import { cut } from "../../overview/bindings.js";
import { shortName } from "../../tasks/sets.js";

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
