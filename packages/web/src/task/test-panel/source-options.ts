import type { SavedCase } from "../../cases/list.js";
import { shortRun } from "../../runs/words.js";

import type { OpenedCase, TestSource } from "./source.js";

const casePrefix = "case:";

/** The cases a panel can take, by their files: those that parse. */
const openable = (cases: readonly SavedCase[]): OpenedCase[] =>
  cases.flatMap(({ file, parsed }) => ("case" in parsed ? [{ file, saved: parsed.case }] : []));

/** The case an option of the Input select stands for, none for an option of another kind. */
export const caseOf = (option: string, cases: readonly SavedCase[]) =>
  openable(cases).find(({ file }) => option === casePrefix + file);

/**
 * The Input select: Typed, the run the panel was opened from, and each case of the task that parses; and the one
 * chosen, which is Typed once the file of the case taken is gone.
 */
export function sourceSelect(source: TestSource | undefined, cases: readonly SavedCase[]) {
  const options = [
    { value: "typed", label: "Typed" },
    ...(source?.runId === undefined ? [] : [{ value: "run", label: "From run " + shortRun(source.runId) }]),
    ...openable(cases).map(({ file }) => ({ value: casePrefix + file, label: "From case " + file })),
  ];
  const chosen = source?.choice === "case" ? casePrefix + (source.opened?.file ?? "") : (source?.choice ?? "typed");
  return { options, value: options.some(({ value }) => value === chosen) ? chosen : "typed" };
}
