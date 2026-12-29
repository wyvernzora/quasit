import type { TestAnswer } from "@quasit/api";

import { brief } from "../../trace/call-facts.js";
import { shortRun } from "../../runs/words.js";
import type { CallNode } from "../../tasks/may-call.js";

import type { CallPath } from "./call-paths.js";
import { fixedAnswer, type RecordedAnswers, recordedMocks, type Source } from "./recorded.js";
import type { Modes } from "./modes.js";

/**
 * The targets the offer pins at once, each once in the rows' order: those the run recorded an answer for and that were
 * not pinned since the run was chosen, of the tools that only read and the prompt tasks, as the design offers the
 * model's answer and the reads. A tool that writes is never pinned at once, nor a task that runs code; whatever mode a
 * target was given by hand, a mock or a live read, is replaced.
 */
export function offerable(rows: readonly CallPath[], recorded: RecordedAnswers, pinned: ReadonlySet<string>) {
  const targets = rows
    .filter(({ node, writes, prompt }) => (node.task === undefined ? !writes : prompt))
    .map(({ node }) => node.target)
    .filter(target => recorded.has(target) && !pinned.has(target));
  return [...new Set(targets)];
}

/** The offer's button: how many targets it pins. */
export const offerLabel = (count: number) => "Pin " + String(count) + " recorded answer" + (count === 1 ? "" : "s");

/** The sentence under the offer's button. */
export const offerHelp = (runId: string) =>
  "The model’s answer and the reads from " + shortRun(runId) + ". Writes stay refused until you choose.";

/**
 * What a pinned row says it answers: the one answer recorded, in brief, or how many calls are answered as recorded, by
 * the run `runId` unless a case holds them, and what the server does with a call given another input, which a task runs
 * and a tool is refused; nothing of that for a task that does not load, which cannot run, nor beside a fixed answer,
 * which answers it.
 */
export function pinText(entries: TestAnswer[], runId: string | undefined, node: Pick<CallNode, "task" | "unloaded">) {
  const run = runId === undefined ? undefined : " in " + shortRun(runId);
  if (entries.length === 1) {
    return "Answers " + brief(entries[0]?.output) + (run === undefined ? "" : ", recorded" + run) + ".";
  }
  const answers = "Answers " + String(entries.length) + " calls as recorded" + (run ?? "") + ".";
  if (node.unloaded || fixedAnswer(entries)) {
    return answers;
  }
  return answers + " A call with another input " + (node.task === undefined ? "is refused." : "runs the task.");
}

/**
 * The answers sent for the pinned targets the run reaches, and whether one of them has no recorded answer to send,
 * which happens only while the run is read or when it could not be.
 */
export function pinnedAnswers(targets: readonly string[], recorded: RecordedAnswers) {
  const answers = new Map<string, TestAnswer[]>();
  let missing = false;
  for (const target of targets) {
    const entries = recorded.get(target) ?? [];
    if (entries.length) {
      answers.set(target, entries);
    } else {
      missing = true;
    }
  }
  return { answers, missing };
}

/** The modes, and the targets pinned since the run or case was chosen, which the offer does not offer again. */
export interface PinState {
  readonly modes: Modes;
  readonly pins: ReadonlySet<string>;
}

/** Pin `targets`, whatever mode each had. */
export const pinAll = ({ modes, pins }: PinState, targets: readonly string[]): PinState => ({
  modes: new Map([...modes, ...targets.map(target => [target, "pinned"] as const)]),
  pins: new Set([...pins, ...targets]),
});

/** Set every pinned target to its default again, as when the run or case its answers come from is dropped. */
export const unpinAll = ({ modes }: PinState): PinState => ({
  modes: new Map([...modes].filter(([, mode]) => mode !== "pinned")),
  pins: new Set(),
});

/**
 * What choosing a run or a case does to the panel, as opening it from one does: its input becomes the text, pretty
 * printed, unless it was not recorded; every mode is the default again with nothing pinned, but for the `modes` a case
 * sets; and a target it holds an answer for answers that when it is mocked, until another is written. The answer
 * `typed` for every other target stays for when it is mocked again; none is mocked now, so none is an answer a reload
 * keeps.
 */
export const takeSource = (
  { input, recorded, modes = new Map() }: Source,
  typed: ReadonlyMap<string, string> = new Map(),
) => ({
  input: input === undefined ? undefined : JSON.stringify(input, null, 2),
  modes,
  pins: new Set([...modes].flatMap(([target, mode]) => (mode === "pinned" ? [target] : []))) as ReadonlySet<string>,
  mocks: new Map([...typed, ...recordedMocks(recorded)]) as ReadonlyMap<string, string>,
});
