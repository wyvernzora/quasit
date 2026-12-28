import { parsed } from "../../schema-form/values.js";
import type { Readiness } from "../../draft/check.js";

import type { CallPath } from "./call-paths.js";
import { modeOf, type Modes, reachedRows } from "./modes.js";
import type { RecordedAnswers } from "./recorded.js";
import { pinnedAnswers } from "./pins.js";
import { draftRetry, unread } from "./wait.js";

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A JSON text that must hold an object, as a test's input and a mocked answer must, or why it is refused. */
export function jsonObject(text: string): { value: JsonObject } | { error: string } {
  const value = parsed(text);
  if (typeof value === "string") return { error: value };
  return isObject(value.value) ? { value: value.value } : { error: "Must be a JSON object." };
}

/** Where a read the plan waits for stands. */
export type ReadStatus = "read" | "reading" | "failed";

export interface Plan {
  readonly task: string;
  readonly rows: readonly CallPath[];
  readonly modes: Modes;
  /** The answer typed for each target, as JSON text; a target without one answers `{}`. */
  readonly mocks: ReadonlyMap<string, string>;
  readonly input: string;
  /** How many errors the problems strip shows. */
  readonly errors: number;
  /** A test is being started, its request not answered yet. */
  readonly starting: boolean;
  /** `GET /contracts`, without which the rows, and so the live tools and the answers, are not known. */
  readonly contracts: ReadStatus;
  /** The draft settled for what a test sends and, for a task with a path, `POST /check` current for the text shown. */
  readonly check: Readiness;
  /** The answers recorded by the run the panel was opened from, which the pinned targets are sent. */
  readonly recorded: RecordedAnswers;
  /** `GET /runs/<id>` of a run chosen whose input and answers are not taken yet, none when no run waits for that. */
  readonly source: ReadStatus | undefined;
}

/** Where a read as `useRead` holds it stands. */
export const readStatus = ({ data, error }: { readonly data?: unknown; readonly error?: string }): ReadStatus =>
  data !== undefined ? "read" : error !== undefined ? "failed" : "reading";

const unique = (names: readonly string[]) => [...new Set(names)];

/** A count with its noun, plural unless it is one. */
const plural = (count: number, noun: string) => String(count) + " " + noun + (count === 1 ? "" : "s");

/**
 * What a test of the panel's plan would send and how the run button shows it. Only the tools of rows the run can
 * reach are live, each named once. Every pinned target is sent what its run recorded and every mocked one its
 * answer, a JSON object as the input must be, also one whose rows are all under a task that does not run: the rows
 * are capped, so the run may reach it by a path that is not listed, and an answer nothing calls costs nothing. The
 * button warns of each target that will write for real, and runs nothing until the contracts and the check are read,
 * nor while the strip shows errors, the input or an answer is not valid, or a test is being started.
 */
export function testPlan({ task, rows, modes, mocks, input, errors, starting, recorded, ...status }: Plan) {
  const reached = reachedRows(rows, modes, recorded);
  const pinned = unique(rows.filter(row => modeOf(row, modes) === "pinned").map(row => row.node.target));
  const { answers, missing } = pinnedAnswers(pinned, recorded);
  const waiting = unread(status, missing);
  const liveTools = reached.filter(({ row, mode }) => mode === "live" && row.node.task === undefined);
  const live = unique(liveTools.map(({ row }) => row.node.target));
  const writes = unique(liveTools.filter(({ row }) => row.writes).map(({ row }) => row.node.target));
  const mockErrors = new Map<string, string>();
  for (const row of rows) {
    const { target } = row.node;
    if (modeOf(row, modes) !== "mocked" || answers.has(target)) continue;
    const answer = jsonObject(mocks.get(target) ?? "{}");
    if ("value" in answer) answers.set(target, [{ output: answer.value }]);
    else mockErrors.set(target, answer.error);
  }
  const typed = jsonObject(input);
  const inputError = "error" in typed ? typed.error : undefined;
  const bad = inputError !== undefined || mockErrors.size > 0;
  const reads = live.length - writes.length;
  const note =
    waiting ??
    (errors > 0
      ? "Fix the errors first."
      : bad
        ? "Fix the input first."
        : writes.length
          ? writes.join(", ") + " will change real data."
          : reads
            ? plural(reads, "live read") + ", no live writes."
            : "No live calls outside Quasit.");
  return {
    label: writes.length ? "Run test with " + plural(writes.length, "live write") : "Run test",
    risk: writes.length > 0,
    disabled: waiting !== undefined || errors > 0 || bad || starting,
    note,
    warn: waiting === undefined && errors === 0 && !bad && writes.length > 0,
    inputError,
    mockErrors,
    retry: draftRetry(status),
    body:
      waiting === undefined && mockErrors.size === 0 && "value" in typed
        ? { task, input: typed.value, test: { live, answers: Object.fromEntries(answers) } }
        : undefined,
  };
}
