import { callIdentity } from "../history/call-identity.js";
import type { JsonObject } from "../json.js";
import { snapshotJson } from "../snapshot-json.js";

import { outcomeOf } from "./outcome.js";
import type { CallOutcome, JournalStep, Recorded, Refusal } from "./port.js";
import type { Taken } from "./replay.js";
import { type AnswerCharge, chargeSaved } from "./saved-charge.js";
import { endOf, type TimeBounds } from "./time.js";
import type { Turns } from "./turns.js";

/** What the journal holds of a task's turn. */
interface Entered extends Recorded<"enter"> {
  /** An earlier attempt had recorded it. */
  readonly isSaved: boolean;
}

/** A call whose open is durable. */
export interface OpenedCall {
  /** When the call was issued, the same in every evaluation of the run. */
  readonly at: number;
  /**
   * Record that the task has its turn and its time begins, and answer from when until when it may run. A host tool's
   * call has no such step.
   */
  readonly enter: (bounds: TimeBounds) => Promise<Entered>;
}

type Run = (opened: OpenedCall) => Promise<JsonObject>;
type Effect = () => Promise<JsonObject>;
type Place = Pick<JournalStep, "path" | "subject">;
type Opening = Taken<Recorded<"open">>;

/** What a call sends, or why it was refused before it could run. */
export interface Sent {
  /** The binding that a task called. The root has none. */
  readonly alias?: string;
  /** A task can send any JSON value, a scalar included, which its target's contract then refuses. */
  readonly input?: JsonObject;
  readonly pinConflict?: true;
  readonly refusal?: Refusal;
  /** What the answer of a host tool costs. Absent if the call cannot run. */
  readonly answer?: AnswerCharge;
}

/** Each gets when the call was issued. */
type EarlyWork = (at: number) => Promise<unknown>;
type EndCall = (run: (at: number) => Promise<JsonObject>) => Promise<CallOutcome>;
type Close = (outcome: CallOutcome) => Taken<Recorded<"close">>;

export interface OpenCall {
  /** The journal holds what the call needs to go on: a host tool's result, or a task's open. */
  readonly isSaved: boolean;
  /** Do this before the call has its turn, as soon as its open is durable. Only the call of a host tool has it. */
  readonly beginEarly?: (work: EarlyWork) => void;
  /**
   * End the call with what `run` does, or with what the journal holds of it. Settles only once what was begun early has
   * ended, also if the evaluation stopped.
   */
  readonly end: (run: Run) => Promise<CallOutcome>;
  /** Take the position of a task's close at once, unless that was done. `end` then ends with this outcome. */
  readonly close?: Close;
}

/**
 * Take the positions a call has when it is issued: its open, and for a host tool its result. A task's close takes its
 * own when the task ends, since the task's calls come between.
 */
export function openCall(
  turns: Turns,
  path: string,
  target: Parameters<typeof callIdentity>[0],
  { alias, input, pinConflict, refusal, answer }: Sent,
): OpenCall {
  const { mode, ...identity } = callIdentity(target);
  const { name, revision } = identity;
  // A copy, since the task that gets the input can change it.
  const details = { ...(mode && { mode }), ...(input !== undefined && { input: snapshotJson(input).data }) };
  const versioned = {
    ...(alias !== undefined && { alias }),
    target: name,
    ...(revision !== undefined && { revision }),
  };
  const isLeaf = !("task" in target);
  const why = { ...(pinConflict && { pinConflict }), ...(refusal && { refusal }) };
  const place = { path, subject: { ...versioned, ...(isLeaf && { leaf: true as const }), ...details, ...why } };
  const open = turns.replay.take({ ...place, kind: "open" }, () => Promise.resolve({ ...identity, ...details }));
  const { end, ...call } = isLeaf
    ? hostResult(turns, place, open, answer)
    : { isSaved: open.isSaved, ...taskClose(turns, place, open) };
  return { ...call, end: run => end(at => run({ at, enter: bounds => enterTask(turns, place, bounds) })) };
}

/** Take the next position for the entry of a task, whose driver may be opened once this resolves. */
async function enterTask(turns: Turns, { path, subject }: Place, bounds: TimeBounds): Promise<Entered> {
  const { replay } = turns;
  const entry = replay.take({ path, kind: "enter", subject }, at => Promise.resolve({ deadlineAt: endOf(at, bounds) }));
  if (!entry.isSaved && !replay.isCaughtUp && replay.hasStepsAfterOpen(path)) {
    replay.refuse(`The journal holds steps of a task without its entry: enter of ${path}`);
  }
  const body = await turns.settle(path, entry);
  // The root, whose path has no slash, has no caller whose recorded end would bound it, and keeps the end that was
  // recorded for it.
  if (path.includes("/") && body.deadlineAt !== endOf(body.at, bounds)) {
    replay.refuse(`What a saved entry says of a task's time is not what bounds it: enter of ${path}`);
  }
  return { ...body, isSaved: entry.isSaved };
}

/** The task runs also when its close is saved. That close has another name if the task now ends otherwise. */
function taskClose(turns: Turns, { path, subject }: Place, open: Opening) {
  let taken: ReturnType<Close> | undefined;
  const close: Close = outcome => {
    const step = { path, kind: "close" as const, subject: { ...subject, outcome } };
    taken ??= turns.replay.take(step, () => Promise.resolve(outcome));
    return taken;
  };
  const end: EndCall = async run => {
    const { at } = await turns.settle(path, open);
    return turns.settle(path, close(await outcomeOf(() => run(at))));
  };
  return { end, close };
}

/**
 * The effect happens inside the write of its result, so a saved result means that nothing runs, and is only charged. It
 * can begin before the call has its turn, but what it came to is decided and stored only then.
 */
function hostResult(turns: Turns, place: Place, open: Opening, answer: AnswerCharge | undefined) {
  const early = Promise.withResolvers<() => Promise<unknown>>();
  const turn = Promise.withResolvers<Effect>();
  let effect: Promise<unknown> | undefined;
  const result = turns.replay.take({ ...place, kind: "result" }, async () => {
    const begin = await early.promise;
    effect = Promise.allSettled([begin()]);
    await effect;
    const ending = outcomeOf(await turn.promise);
    effect = ending;
    const outcome = await ending;
    return { ...outcome, chargedBytes: answer?.chargedBytes() ?? 0 };
  });
  const beginEarly = (work: EarlyWork) => {
    // An open that cannot be stored stops the evaluation.
    open.body.then(
      ({ at }) => {
        early.resolve(() => work(at));
      },
      () => undefined,
    );
  };
  const end: EndCall = async run => {
    try {
      const { at } = await turns.settle(place.path, open);
      early.resolve(() => Promise.resolve());
      turn.resolve(() => run(at));
      const body = await turns.settle(place.path, result);
      if (result.isSaved && !chargeSaved(body, answer)) {
        turns.replay.refuse(`What a saved result was charged is not what its call costs: result of ${place.path}`);
      }
      return body;
    } finally {
      // An evaluation that stopped leaves the write unsettled, but its tool may still be running.
      await effect;
    }
  };
  return { isSaved: result.isSaved, beginEarly, end };
}
