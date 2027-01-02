import type { NamedTask } from "../../saved/members.js";

import { type Allowances, type ModelOffer, offerFor } from "./allowances.js";
import { type Asked, type CallPath, isPrompt } from "./call-paths.js";
import { jsonObject } from "./json-object.js";
import { modeCounts, modeOf, type Modes, reachedRows } from "./modes.js";
import { type NoteWords, noteWords } from "./plan-words.js";
import { recordedFor, type RecordedAnswers, type RunSource } from "./recorded.js";

/** Where a read that a screen waits for stands. */
export type ReadStatus = "read" | "reading" | "failed";

/** What is typed and chosen in the panel. */
export interface Typed {
  readonly input: string;
  readonly modes: Modes;
  /** The answer typed for each target, as JSON text; a target without one answers `{}`. */
  readonly mocks: ReadonlyMap<string, string>;
  readonly allowances: Allowances;
  /** The run that the panel was opened from. */
  readonly source: RunSource | undefined;
}

export interface Planned {
  /** The task that is tested as the draft has it. */
  readonly task: NamedTask;
  readonly rows: readonly CallPath[];
  readonly typed: Typed;
  /** How many errors the Problems strip shows. */
  readonly errors: number;
  readonly isStarting: boolean;
}

const uniqueBy = <Item>(items: readonly Item[], keyOf: (item: Item) => string) => [
  ...new Map(items.map(item => [keyOf(item), item])).values(),
];

/** The modes that can still be: a target is not pinned any more where the run or the case has no answer for it. */
const modesWith = (modes: Modes, recorded: RecordedAnswers): Modes =>
  new Map([...modes].filter(([id, mode]) => mode !== "pinned" || recorded.has(id)));

/** The answers that a test is given, each for its target. */
export type GivenAnswers = Extract<Asked["given"], { readonly answers: unknown }>["answers"];

/** What is typed for the rows that the test reaches, or why it cannot be sent. */
interface Reached {
  readonly rows: readonly CallPath[];
  readonly modes: Modes;
  readonly mocks: Typed["mocks"];
  readonly recorded: RecordedAnswers;
}

/** The mocked answers by target, and why each that cannot be sent is refused. */
function mocksOf({ rows, modes, mocks }: Reached) {
  const answers: GivenAnswers = [];
  const errors = new Map<string, string>();
  for (const { id, target } of rows.filter(row => modeOf(row, modes) === "mocked")) {
    const typed = jsonObject(mocks.get(id) ?? "{}");
    if ("value" in typed) {
      answers.push({ kind: "mock", target, output: typed.value });
    } else {
      errors.set(id, typed.error);
    }
  }
  return { answers, errors };
}

const pinnedAnswers = ({ rows, modes, recorded }: Reached): GivenAnswers =>
  rows
    .filter(row => modeOf(row, modes) === "pinned")
    .flatMap(({ id, target }) =>
      (recorded.get(id)?.answers ?? []).map(({ input, output }) =>
        input ? { kind: "recorded", target, input, output } : { kind: "mock", target, output },
      ),
    );

/** The models that a test asks: of the task itself, and of each prompt task that it runs. */
function modelOffers(task: NamedTask, live: readonly CallPath[], allowances: Allowances): readonly ModelOffer[] {
  const prompts = [task, ...live.flatMap(row => row.task ?? [])].filter(isPrompt);
  return uniqueBy(prompts, ({ taskId }) => taskId).flatMap(each => offerFor(each, allowances));
}

export interface Plan extends NoteWords {
  /** As they are where what the panel was opened from has the answers that they need. */
  readonly modes: Modes;
  readonly recorded: RecordedAnswers;
  /** What the run or the case calls that is nothing the task can call now, by name. */
  readonly left: readonly string[];
  readonly offers: readonly ModelOffer[];
  /** What would write for real: the tools of connections alone, as one of the server's own acts on nothing shared. */
  readonly writes: readonly CallPath[];
  readonly counts: ReturnType<typeof modeCounts>;
  readonly inputError: string | undefined;
  readonly mockErrors: ReadonlyMap<string, string>;
  /** What is checked and started, unless something has to be put right first. */
  readonly asked: Asked | undefined;
}

/** The test of the panel as it stands, and how the run button shows it. Only what it reaches is in it, and once. */
export function testPlan({ task, rows, typed, errors, isStarting }: Planned): Plan {
  const { answers: recorded, left } = recordedFor(rows, typed.source);
  const modes = modesWith(typed.modes, recorded);
  const reached = uniqueBy(
    reachedRows(rows, modes, recorded).map(({ row }) => row),
    ({ id }) => id,
  );
  const live = reached.filter(row => modeOf(row, modes) === "live");
  const tools = live.filter(({ target }) => target.kind !== "task");
  const outside = tools.filter(({ target }) => target.kind === "connection");
  const writes = outside.filter(row => row.writes);
  const offers = modelOffers(task, live, typed.allowances);
  const given = { rows: reached, modes, mocks: typed.mocks, recorded };
  const mocked = mocksOf(given);
  const input = jsonObject(typed.input);
  const isBad = "error" in input || mocked.errors.size > 0;
  const words = noteWords({ isStarting, errors, isBad, offers, writes, reads: outside.length - writes.length });
  const may = { live: tools.map(({ target }) => target), modelGrants: offers.flatMap(({ grant }) => grant ?? []) };
  const answers = [...mocked.answers, ...pinnedAnswers(given)];
  return {
    ...words,
    ...{ modes, recorded, left, offers, writes, counts: modeCounts(rows, modes, recorded) },
    ...{ inputError: "error" in input ? input.error : undefined, mockErrors: mocked.errors },
    asked:
      "value" in input && !words.disabled
        ? { root: task.taskId, may, given: { input: input.value, answers } }
        : undefined,
  };
}
