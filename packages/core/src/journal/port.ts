import type { QuasitError } from "../errors.js";
import type { Json, JsonObject } from "../json.js";
import type { CallMode } from "../test-run/plan.js";
import type { TokenUsage } from "../token-usage.js";

/** The version of the order and the form in which an evaluation takes its positions. */
export const journalProtocol = 5;

/** How a call ended, as data. A task's failure never has an `errorText`. */
export type CallOutcome =
  | { readonly status: "succeeded"; readonly output: JsonObject }
  | {
      readonly status: "failed" | "cancelled";
      readonly error: QuasitError["code"];
      /** At most 1,024 characters. */
      readonly message: string;
      /** What the tool reported to its direct caller. Absent when it reported nothing. */
      readonly errorText?: string;
    };

/** How a host tool's call ended, with what its answer was charged. */
export type CallResult = CallOutcome & {
  /**
   * The bytes of the output or of the text that the tool reported, also when the output then broke the tool's contract
   * or was over a limit. Zero when nothing was charged.
   */
  readonly chargedBytes: number;
};

/** What a request of a task's driver came to. Its output is what `send` resolved with. */
export type RequestResult = CallOutcome & {
  /** Whether it was taken from `maxModelRequests`, as 0 or 1. Also 1 if none was left, which ended the task. */
  readonly requests: number;
  /** The model tokens that it used, as far as they are known, however it ended. */
  readonly usage?: TokenUsage;
};

/** Why a call failed. */
export type Failure = Pick<Exclude<CallOutcome, { status: "succeeded" }>, "error" | "message">;

/** Why a call was refused before it could run, such as the limit it would exceed. */
export interface Refusal extends Failure {
  /** What its input was charged all the same. Zero when it was refused before that. */
  readonly chargedBytes: number;
}

/** What a call was before any of its work. */
export interface CallOpening {
  readonly name: string;
  readonly driver: string;
  readonly revision?: string;
  readonly readOnly?: true;
  readonly mode?: CallMode;
  readonly unlisted?: true;
  /** Absent only in a call that a task issued and that was refused before it could run. The root always has it. */
  readonly input?: Json;
}

/** Until when a task that was entered may run. */
export interface TaskEntry {
  /** Whole milliseconds since the epoch, and never after the end of the task that called it, moved by the waits before. */
  readonly deadlineAt: number;
}

/**
 * What core gives to be recorded at each kind of step. A host tool's call has an open and a result. A task's has an
 * open and a close, and between them an `enter` from its turn. The time of a called task counts from it if the host
 * gives a clock, also when a later evaluation goes on with the task. A task has no `enter` if it was refused, its input
 * breaks its contract, it was cancelled before its turn, or its limit is zero or its caller had stopped, nor, without a
 * clock, if its time was over as soon as its account was made. Nor has the root if its run failed or ran out of time
 * before its tools were bound. A task that is stopped later but before its driver is opened, by its own deadline too,
 * has one. A request that a task's driver makes itself has an `ask` and an `answer`, as a host tool's call has an open
 * and a result.
 */
export interface JournalBodies {
  readonly open: CallOpening;
  readonly enter: TaskEntry;
  readonly result: CallResult;
  readonly close: CallOutcome;
  /** The request as the driver gave it. */
  readonly ask: JsonObject;
  readonly answer: RequestResult;
}

export type StepKind = keyof JournalBodies;

/** What a journal stores of a step, and when the step took its position: whole milliseconds since the epoch. */
export type Recorded<K extends StepKind> = JournalBodies[K] & { readonly at: number };

/** A step that an earlier attempt saved. The name alone decides whether it is the evaluation's own. */
export interface SavedStep {
  readonly name: string;
  readonly kind: StepKind;
  readonly path: string;
}

export interface JournalStep<K extends StepKind = StepKind> {
  readonly protocol: number;
  /** The root is `0`. Each call and request adds a slash and its number among those of its task. */
  readonly path: string;
  readonly kind: K;
  readonly subject: {
    /** The binding that the caller used, since two can lead to one target. Absent for the root. */
    readonly alias?: string;
    readonly target: string;
    readonly revision?: string;
    readonly mode?: CallMode;
    /**
     * The call has a result, whose position is the next after its open's: a host tool's, or that of a task which a test
     * run answers. Both steps have it, and neither step of a call that has a close. An `ask` and its `answer` are such a
     * pair too.
     */
    readonly leaf?: true;
    /** The exact input of the target, after pins, as it was when the call was issued. Absent only with a `refusal`. */
    readonly input?: Json;
    /**
     * The input could not take the binding's pins, so no target accepts it. A call that the pins fit can have the same.
     */
    readonly pinConflict?: true;
    /** In place of the input of a call that a task issued and that was refused before it could run. */
    readonly refusal?: Refusal;
    /** Only a close has it, so that a task that ends otherwise than it did has another name. */
    readonly outcome?: CallOutcome;
  };
}

/** One run's record of its calls, which a repeated evaluation of the run is answered from. */
export interface Journal {
  /** The steps that earlier attempts saved, by position. It does not change during an evaluation. */
  readonly saved: ReadonlyMap<number, SavedStep>;
  /**
   * Equal steps have equal names, and any difference between two steps makes their names differ, the sign of a zero in
   * an input included. A throw is a failure of the journal and ends the run. A close's subject holds the outcome as well,
   * so a limit on the size of a subject must be above an input and an output together with the subject's other members.
   */
  name(step: JournalStep): string;
  /**
   * Called once for each position, synchronously and in order from 0. Resolves with the position's body as it is stored:
   * the saved one, without calling `write`, or else what `write` resolves with, and the time `at` that it was given,
   * once that is durable. That time is when this was called, by the journal's one clock. `write` is called
   * at most once and never rejects. It may take as long as the call, or as long as others before it, and may never
   * settle once the evaluation stopped, which gives a call that it cuts off no outcome. What becomes of a write that had
   * begun is the journal's affair. Before the call begins the write does nothing, and after the call has ended it can
   * wait for those before it, so nothing scarce, such as a session of a database, should be held for it. Rejects only
   * when the journal itself fails, which stops the evaluation.
   */
  record<K extends StepKind>(
    position: number,
    name: string,
    step: JournalStep<K>,
    write: (at: number) => Promise<JournalBodies[K]>,
  ): Promise<Recorded<K>>;
}

/** The evaluation is not the one its journal records. No task sees this error, so none can catch it. */
export class ReplayError extends Error {
  override name = "ReplayError";
}
