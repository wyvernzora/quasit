import { type CallPath, isPrompt } from "./call-paths.js";
import { fixedAnswer, type RecordedAnswers } from "./recorded.js";

/** How a test answers a call: it runs, it gets what a run recorded, it gets what is written here, or it is refused. */
export type TestMode = "live" | "pinned" | "mocked" | "refused";

/** The mode chosen for each target, by its `id`, which every row of it shares. */
export type Modes = ReadonlyMap<string, TestMode>;

/** The modes a row offers. Only a tool can be refused, and only what has a `recorded` answer be pinned. */
export const modeChoices = (row: CallPath, recorded = false): readonly TestMode[] =>
  (["live", "pinned", "mocked", "refused"] as const).filter(
    mode => (mode !== "pinned" || recorded) && (mode !== "refused" || row.target.kind !== "task"),
  );

/** A row's mode: the one chosen for its target, else a task runs and a tool is refused, as the server does. */
export const modeOf = ({ id, target }: CallPath, modes: Modes): TestMode =>
  modes.get(id) ?? (target.kind === "task" ? "live" : "refused");

/** The rows by their keys, which name them, so that a row's parent is found without scanning every row. */
export type RowIndex = ReadonlyMap<string, CallPath>;

export const rowIndex = (rows: readonly CallPath[]): RowIndex => new Map(rows.map(row => [row.key, row]));

const none: RecordedAnswers = new Map();

/**
 * The first task above a row that does not run, so that the run never reaches the row; none when every one runs. A
 * mocked task does not run, nor one pinned to a fixed answer; one pinned by input alone runs for a call with another.
 */
export function blockedBy(row: CallPath, index: RowIndex, modes: Modes, pins = none): CallPath | undefined {
  const parent = (of: CallPath) => (of.parent === undefined ? undefined : index.get(of.parent));
  for (let above = parent(row); above; above = parent(above)) {
    const mode = modeOf(above, modes);
    if (mode !== "live" && (mode !== "pinned" || fixedAnswer(pins.get(above.id)))) {
      return above;
    }
  }
  return undefined;
}

/** The rows a run can reach, each with its mode. */
export function reachedRows(rows: readonly CallPath[], modes: Modes, pins = none) {
  const index = rowIndex(rows);
  return rows.filter(row => !blockedBy(row, index, modes, pins)).map(row => ({ row, mode: modeOf(row, modes) }));
}

/** The connection of a tool, by its name. */
const connectionOf = ({ node }: CallPath) => node.target.slice(0, Math.max(node.target.indexOf("/"), 0));

/** What a row's sentence is worded against: the rows by key, the modes, and the answers pinned targets give. */
export interface RowContext {
  readonly index: RowIndex;
  readonly modes: Modes;
  /** For a pinned row, what it answers. */
  readonly pinned?: string | undefined;
  readonly pins?: RecordedAnswers;
}

/** The sentence under a row, and whether it warns. For a pinned row `pinned` says what it answers. */
export function rowText(row: CallPath, { index, modes, pinned = "", pins = none }: RowContext) {
  const blocked = blockedBy(row, index, modes, pins);
  if (blocked) {
    return { text: "Not reached: " + blocked.node.title + " is " + modeOf(blocked, modes) + "." };
  }
  if (row.loop) {
    return { text: "Calls back into a task already above it." };
  }
  return modeText(row, modeOf(row, modes), pinned);
}

/** What a live call does. A tool of the server's own changes nothing that another run has. */
function liveText(row: CallPath) {
  if (row.isMissing) {
    return { text: "" };
  }
  if (row.target.kind === "task") {
    return { text: isPrompt(row.task) ? "Runs the prompt with the model." : "Runs the task’s code." };
  }
  if (row.target.kind === "builtin") {
    return { text: "Live: uses storage of this test alone, which starts empty." };
  }
  return row.writes
    ? { text: "Live: this changes " + connectionOf(row) + " for real.", warn: true }
    : { text: "Live: reads " + connectionOf(row) + "." };
}

/** What a row's mode does, for a row the run reaches. */
function modeText(row: CallPath, mode: TestMode, pinned: string): { text: string; warn?: boolean } {
  switch (mode) {
    case "pinned":
      return { text: pinned };
    case "mocked":
      return { text: "Answers what you write:" };
    case "refused":
      return { text: "Refused. The call fails if the run makes it." };
    default:
      return liveText(row);
  }
}

/** How many rows the run can reach in each mode; a row under a task that does not run counts in none. */
export function modeCounts(rows: readonly CallPath[], modes: Modes, pins = none): Readonly<Record<TestMode, number>> {
  const counts = { live: 0, pinned: 0, mocked: 0, refused: 0 };
  for (const { mode } of reachedRows(rows, modes, pins)) {
    counts[mode] += 1;
  }
  return counts;
}
