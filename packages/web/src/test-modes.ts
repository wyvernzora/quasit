import type { CallPath } from "./call-paths.js";
import { fixedAnswer, type RecordedAnswers } from "./recorded.js";

/**
 * How a test run answers a call: it runs or is made for real, it gets the answer a run recorded for it, it gets the
 * answer written for it, or it is refused.
 */
export type TestMode = "live" | "pinned" | "mocked" | "refused";

/**
 * The mode chosen for each target. The server sets a mode per target, so every row of one target shares it. A map, as
 * every collection by target is, since a task may be named as a member every object inherits, such as `constructor`.
 */
export type Modes = ReadonlyMap<string, TestMode>;

/**
 * The modes a row offers: a task runs or is answered; a tool may also be refused. Only a target the test's run
 * `recorded` an answer for can be pinned.
 */
export const modeChoices = (row: CallPath, recorded = false): readonly TestMode[] =>
  (["live", "pinned", "mocked", "refused"] as const).filter(
    mode => (mode !== "pinned" || recorded) && (mode !== "refused" || row.node.task === undefined),
  );

/** A row's mode: the one chosen for its target, else a task runs and a tool is refused, as the server does. */
export function modeOf(row: CallPath, modes: Modes): TestMode {
  const { target, task } = row.node;
  return modes.get(target) ?? (task === undefined ? "refused" : "live");
}

/** The rows by their keys, which name them, so that a row's parent is found without scanning every row. */
export type RowIndex = ReadonlyMap<string, CallPath>;

export const rowIndex = (rows: readonly CallPath[]): RowIndex => new Map(rows.map(row => [row.key, row]));

const none: RecordedAnswers = new Map();

/**
 * The first task above a row that does not run, so that the run never reaches the row; none when every one runs. A
 * mocked task does not run, nor one pinned to one fixed answer; one pinned by input runs for a call with another.
 */
export function blockedBy(row: CallPath, index: RowIndex, modes: Modes, pins = none): CallPath | undefined {
  const parent = (of: CallPath) => (of.parent === undefined ? undefined : index.get(of.parent));
  for (let above = parent(row); above; above = parent(above)) {
    const mode = modeOf(above, modes);
    if (mode !== "live" && (mode !== "pinned" || fixedAnswer(pins.get(above.node.target)))) return above;
  }
  return undefined;
}

/** The rows a run can reach, each with its mode. */
export function reachedRows(rows: readonly CallPath[], modes: Modes, pins = none) {
  const index = rowIndex(rows);
  return rows.filter(row => !blockedBy(row, index, modes, pins)).map(row => ({ row, mode: modeOf(row, modes) }));
}

/** The connection a tool belongs to as the sentences name it: the server's own storage, or its namespace. */
const whose = ({ node }: CallPath) =>
  node.builtIn ? "built-in storage" : node.target.slice(0, Math.max(node.target.indexOf("/"), 0));

/**
 * The sentence under a row, in the design's words, and whether it warns: that the run never reaches it, that it calls
 * back into a task above it, or what its mode does; for a pinned row, `pinned` says what it answers.
 */
export function rowText(row: CallPath, index: RowIndex, modes: Modes, pinned = "", pins = none) {
  const blocked = blockedBy(row, index, modes, pins);
  if (blocked) return { text: "Not reached: " + blocked.node.title + " is " + modeOf(blocked, modes) + "." };
  if (row.loop) return { text: "Calls back into a task already above it." };
  const mode = modeOf(row, modes);
  if (mode === "pinned") return { text: pinned };
  if (mode === "mocked") return { text: "Answers what you write:" };
  if (mode === "refused") return { text: "Refused. The run stops if it makes this call." };
  if (row.node.task !== undefined)
    return { text: row.prompt ? "Runs the prompt with the model." : "Runs the code in the version in view." };
  if (row.writes) return { text: "Live: this changes " + whose(row) + " for real.", warn: true };
  return { text: "Live: reads " + whose(row) + "." };
}

/** How many rows the run can reach in each mode; a row under a task that does not run counts in none. */
export function modeCounts(rows: readonly CallPath[], modes: Modes, pins = none): Readonly<Record<TestMode, number>> {
  const counts = { live: 0, pinned: 0, mocked: 0, refused: 0 };
  for (const { mode } of reachedRows(rows, modes, pins)) counts[mode] += 1;
  return counts;
}

/**
 * What a reload keeps of the modes: only the mocked answers, so that a reload never leaves a write armed. A target
 * with a kept answer is mocked again, and every other is a task that runs or a tool that is refused.
 */
export function keptAnswers(mocks: ReadonlyMap<string, string>, modes: Modes): Record<string, string> {
  return Object.fromEntries([...mocks].filter(([target]) => modes.get(target) === "mocked"));
}

/** The answers a reload starts from, which were kept by their own targets only, and their modes: each mocked. */
export function fromKept(answers: Readonly<Record<string, string>>) {
  const mocks: ReadonlyMap<string, string> = new Map(Object.entries(answers));
  const modes: Modes = new Map([...mocks.keys()].map(target => [target, "mocked"]));
  return { mocks, modes };
}
