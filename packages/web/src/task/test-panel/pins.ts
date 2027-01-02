import { counted } from "../../draft/words.js";
import { exactJson } from "../../format/exact-json.js";
import { brief } from "../../trace/call-facts.js";

import { type CallPath, isPrompt } from "./call-paths.js";
import type { Modes } from "./modes.js";
import { type Recorded, type RecordedAnswers, recordedMocks, type RunSource } from "./recorded.js";

/**
 * The targets the offer pins at once, each once in the rows' order: those with a recorded answer that were not pinned
 * since the run was chosen, of the tools that only read and the prompt tasks. A tool that writes is never pinned at
 * once, nor a task that runs code. Whatever mode a target was given by hand is replaced.
 */
export function offerable(rows: readonly CallPath[], recorded: RecordedAnswers, pinned: ReadonlySet<string>) {
  const targets = rows
    .filter(({ target, task, writes }) => (target.kind === "task" ? isPrompt(task) : !writes))
    .map(({ id }) => id)
    .filter(id => recorded.has(id) && !pinned.has(id));
  return [...new Set(targets)];
}

/** The offer's button: how many targets it pins. */
export const offerLabel = (count: number) => "Pin " + counted(count, "recorded answer");

/** The sentence under the offer's button. */
export const offerHelp = (from: string) =>
  "The answers recorded in " + from + ". Writes stay refused until you choose.";

/** What of the run has no answer to pin here. */
export const leftText = (left: readonly string[]) =>
  "Left out, since the task cannot call it any more: " + left.join(", ") + ".";

/** What becomes of a call with another input than those that were recorded. */
function otherwiseText({ target, task }: CallPath) {
  if (target.kind !== "task") {
    return "is refused.";
  }
  return isPrompt(task) ? "fails, since no model is allowed." : "runs the task.";
}

/** What a pinned row says it answers, and what becomes of a call that none of the answers is for. */
export function pinText({ answers, unanswered }: Recorded, from: string, row: CallPath) {
  const fixed = answers.find(({ input }) => input === undefined);
  if (fixed) {
    return "Answers any input with " + brief(fixed.output) + ", recorded in " + from + ".";
  }
  return [
    "Answers " + counted(answers.length, "call") + " as recorded in " + from + ".",
    ...(unanswered > 0 ? ["Left out, as failed or not told: " + counted(unanswered, "call") + "."] : []),
    "A call with another input " + otherwiseText(row),
  ].join(" ");
}

/**
 * What choosing a run does to the panel: its input becomes the text, every mode is the default again, and a target that
 * it holds an answer for answers that when it is mocked, until another is written. The answer typed for every other
 * target stays for when it is mocked again.
 */
export const takeSource = (
  { input }: Pick<RunSource, "input">,
  recorded: RecordedAnswers,
  typed: ReadonlyMap<string, string>,
) => ({
  input: exactJson(input, 2),
  modes: new Map() as Modes,
  mocks: new Map([...typed, ...recordedMocks(recorded)]) as ReadonlyMap<string, string>,
});
