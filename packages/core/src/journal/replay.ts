import { addAbortListener } from "node:events";

import type { History } from "../budget/deadline.js";
import type { RunBudget } from "../budget/run.js";
import { codes, QuasitError } from "../errors.js";

import { failureOf } from "./outcome.js";
import {
  type Journal,
  type JournalBodies,
  journalProtocol,
  type JournalStep,
  type Recorded,
  ReplayError,
  type StepKind,
} from "./port.js";

/** A position taken in the journal. */
export interface Taken<B> {
  readonly isSaved: boolean;
  readonly body: Promise<B>;
}

export const cancelled = () => new QuasitError(codes.cancelled, "Invocation cancelled");

/**
 * Why a deadline has aborted: its time or a limit ran out, or else a cancellation. Nothing if it has not. A new error
 * each time, since a task can change the one it gets.
 */
export function stopOf(deadline: RunBudget["deadline"]): QuasitError | undefined {
  try {
    deadline.check();
    return undefined;
  } catch (error) {
    const { code, message } = failureOf(error);
    return new QuasitError(code, message);
  }
}

/** `work`, unless `signal` aborts first, which rejects with `reason`. */
export async function unlessAborted<T>(
  work: Promise<T>,
  signal: AbortSignal,
  reason: () => unknown = cancelled,
): Promise<T> {
  const stopped = Promise.withResolvers<never>();
  const stop = () => {
    stopped.reject(reason());
  };
  const listener = addAbortListener(signal, stop);
  if (signal.aborted) {
    // The listener would come only after what is issued next has been refused.
    stop();
  }
  try {
    return await Promise.race([work, stopped.promise]);
  } finally {
    listener[Symbol.dispose]();
  }
}

export const callerOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

/**
 * Matches the positions of one evaluation with those its journal has saved. A difference, a failure of the journal or
 * the host's own signal stops the evaluation for good: `signal` aborts, no more positions are taken and what is being
 * written never settles. So a call that was cut off leaves no outcome, and a repeated evaluation makes it again.
 */
export class Replay implements History {
  readonly #journal: Journal;
  /** The kind and the path of each saved step. */
  readonly #places: ReadonlySet<string>;
  readonly #host: AbortSignal | undefined;
  readonly #stopped = new AbortController();
  readonly #caughtUp = Promise.withResolvers<undefined>();
  readonly signal: AbortSignal = this.#stopped.signal;
  readonly #cancel = () => {
    this.#stop(cancelled());
  };
  /** What is still to be stored of each task by its path: its open and its entry, and the calls of host tools it made. */
  readonly #storing = new Map<string, Set<Promise<unknown>>>();
  /** The last close that was taken, until it is stored. It waits for those before it, so for all tasks below its own. */
  #lastClose: Promise<unknown> | undefined;
  /** The last close that was taken before that of the task at each path, until the task's own is stored. */
  readonly #closesBefore = new Map<string, Promise<unknown> | undefined>();
  #next = 0;
  #unmatched: number;
  #failure: { readonly error: unknown } | undefined;

  constructor(journal: Journal, host: AbortSignal | undefined) {
    this.#journal = journal;
    this.#host = host;
    this.#places = new Set(Array.from(journal.saved.values(), ({ kind, path }) => `${kind} ${path}`));
    this.#unmatched = journal.saved.size;
    this.#noteMatches();
    host?.addEventListener("abort", this.#cancel);
    if (host?.aborted) {
      this.#cancel();
    }
  }

  /**
   * Take the next position, synchronously. `write` makes its body. It runs once every saved position is matched and every
   * close that was taken before is stored, and for a close also all that is below it. A result, whose position is older
   * than what it says, is stored only after the closes that were taken until then, but for those from its own caller's on,
   * which wait for it. So a caller that goes on or ends while a task that it left still stops has nothing stored of that
   * before the task's end is.
   */
  take<K extends StepKind>(
    step: Omit<JournalStep<K>, "protocol">,
    write: (at: number) => Promise<JournalBodies[K]>,
  ): Taken<Recorded<K>> {
    const isSaved = this.#journal.saved.has(this.#next);
    const before = this.#storedBefore(step);
    const body = this.#record({ protocol: journalProtocol, ...step }, before, write);
    // A failure stops the evaluation, also when nothing waits for this body.
    body.catch(() => undefined);
    this.#noteStoring(step, body);
    return { isSaved, body };
  }

  get unmatched() {
    return this.#unmatched;
  }

  get caughtUp() {
    return this.#caughtUp.promise;
  }

  /** Whether every saved position is matched. Only then may anything new start. */
  get isCaughtUp() {
    return this.#unmatched === 0;
  }

  /** Stop if a saved position is still unmatched, where nothing can reach it any more. */
  expectAllMatched() {
    if (!this.isCaughtUp) {
      this.#stop(new ReplayError("The evaluation cannot reach all that its journal holds"));
    }
  }

  /** Stop, since what is saved cannot be of this evaluation. */
  refuse(reason: string): never {
    this.#stop(new ReplayError(reason));
    throw cancelled();
  }

  /** Whether an earlier attempt saved this step of the task at `path`. */
  holds(kind: "enter" | "close", path: string) {
    return this.#places.has(`${kind} ${path}`);
  }

  /** What the time of the task at `path` waits for, if an earlier attempt entered or ended it. */
  historyOf(path: string): History | undefined {
    return this.holds("enter", path) || this.holds("close", path) ? this : undefined;
  }

  /** Whether an earlier attempt saved more of the task at `path` than that it was called. */
  hasStepsAfterOpen(path: string) {
    const steps = [...this.#journal.saved.values()];
    return steps.some(step => step.path.startsWith(path + "/") || (step.path === path && step.kind !== "open"));
  }

  /** The result of the evaluation, or else what stopped it, whatever a task made of that. */
  async conclude<T>(evaluation: Promise<T>): Promise<T> {
    const [ended] = await Promise.allSettled([unlessAborted(evaluation, this.signal)]);
    this.#host?.removeEventListener("abort", this.#cancel);
    if (this.#failure) {
      throw this.#failure.error;
    }
    if (ended.status === "rejected") {
      throw ended.reason;
    }
    return ended.value;
  }

  #storedBefore({ kind, path }: Pick<JournalStep, "kind" | "path">) {
    const within = kind === "close" ? (this.#storing.get(path) ?? []) : [];
    return [...(this.#lastClose ? [this.#lastClose] : []), ...within];
  }

  #noteStoring({ kind, path, subject }: Pick<JournalStep, "kind" | "path" | "subject">, body: Promise<unknown>) {
    if (kind === "close") {
      this.#closesBefore.set(path, this.#lastClose);
      this.#lastClose = body;
      void Promise.allSettled([body]).then(() => {
        this.#closesBefore.delete(path);
        if (this.#lastClose === body) {
          this.#lastClose = undefined;
        }
      });
      return;
    }
    const task = subject.leaf ? callerOf(path) : path;
    const storing = this.#storing.get(task) ?? new Set();
    this.#storing.set(task, storing.add(body));
    void Promise.allSettled([body]).then(() => {
      storing.delete(body);
      if (storing.size === 0) {
        this.#storing.delete(task);
      }
    });
  }

  async #record<K extends StepKind>(
    step: JournalStep<K>,
    before: readonly Promise<unknown>[],
    write: (at: number) => Promise<JournalBodies[K]>,
  ) {
    if (this.signal.aborted) {
      throw cancelled();
    }
    const position = this.#next++;
    try {
      const name = this.#journal.name(step);
      this.#match(position, name, step);
      return await this.#journal.record(position, name, step, at => this.#write(step, before, () => write(at)));
    } catch (error) {
      this.#stop(error);
      throw cancelled();
    }
  }

  #match(position: number, name: string, { kind, path }: JournalStep) {
    const saved = this.#journal.saved.get(position)?.name;
    if (saved === undefined) {
      return;
    }
    if (saved !== name) {
      throw new ReplayError(
        `The evaluation differs from its journal at position ${String(position)}: ${kind} of ${path}`,
      );
    }
    this.#unmatched--;
    this.#noteMatches();
  }

  #noteMatches() {
    if (this.isCaughtUp) {
      this.#caughtUp.resolve(undefined);
    }
  }

  /** What a result waits for once it is known. A close of its caller, or of a task above that, waits for the result. */
  #closeBeforeResult(path: string) {
    const caller = callerOf(path);
    return this.#closesBefore.has(caller) ? this.#closesBefore.get(caller) : this.#lastClose;
  }

  async #write<B>(
    { kind, path }: JournalStep,
    before: readonly Promise<unknown>[],
    write: () => Promise<B>,
  ): Promise<B> {
    await this.#caughtUp.promise;
    if (before.length > 0) {
      // One that fails stops the evaluation.
      await Promise.allSettled(before);
    }
    const body = await write();
    const close = kind === "result" || kind === "answer" ? this.#closeBeforeResult(path) : undefined;
    if (close) {
      await Promise.allSettled([close]);
    }
    // A journal may keep a rejection as the call's result, so what was stopped has none at all.
    return this.signal.aborted ? new Promise<never>(() => undefined) : body;
  }

  #stop(error: unknown) {
    this.#failure ??= { error };
    this.#stopped.abort();
  }
}
