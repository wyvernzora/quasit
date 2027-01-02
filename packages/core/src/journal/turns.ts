import { callerOf, type Replay, type Taken, unlessAborted } from "./replay.js";

/** Something that waits to go on, at the place of its call in the run. */
export interface Turn {
  readonly path: string;
  /** What it needs next is in the journal, so it may go on before every saved position is matched. */
  readonly isSaved: boolean;
  begin(): void;
  /** Absent if the call does all in its turn, and those of the same task after it wait for that. */
  readonly early?: EarlyStart;
}

interface EarlyStart {
  /**
   * How many calls of the task, from the one that has its turn on, may have begun what they do outside of the run. Each
   * counts, also one that does nothing there, such as one that is saved. So a later evaluation, for which more is saved,
   * begins nothing that had no place before.
   */
  readonly places: number;
  /** Begin what the call does outside of the run, unless it was begun. */
  begin(): void;
}

/** The order in which calls were issued, a task's own calls coming right after it. */
const { compare } = new Intl.Collator("en", { numeric: true });

/** Whether the call at the path `one` comes before that at `other` in the run. */
export const isBefore = (one: string, other: string) => compare(one, other) < 0;

/**
 * Lets one call of a run go on at a time. Once every call and task that was going on rests, the oldest that may go on
 * has its turn, and calls of its task right after it may begin what they do outside of the run. They are answered in
 * their turns all the same. Nothing new starts while a saved position is unmatched, so calls that need nothing new go
 * first until then. If there are none, nothing can reach what is left.
 */
export class Turns {
  #waiting: Turn[] = [];
  /** The paths of what goes on by itself. More than one do when a task stops while its calls are under way. */
  readonly #moving = new Set<string>();
  readonly #left = new Set<Promise<unknown>>();

  constructor(readonly replay: Replay) {}

  resume(path: string) {
    this.#moving.add(path);
  }

  /** What is at `path` goes on only after something else did. */
  rest(path: string) {
    this.#moving.delete(path);
    if (this.#moving.size === 0) {
      this.#pass();
    }
  }

  /** Nothing waits for this work any more but the end of the evaluation. */
  leave(work: Promise<unknown>) {
    this.#left.add(work);
  }

  /** Resolves once all that was left has ended. Never rejects. */
  async leftEnded() {
    await Promise.allSettled(this.#left);
  }

  add(turn: Turn) {
    const before = this.#waiting.findLastIndex(({ path }) => isBefore(path, turn.path));
    this.#waiting.splice(before + 1, 0, turn);
  }

  withdraw(turns: ReadonlySet<Turn>) {
    this.#waiting = this.#waiting.filter(turn => !turns.has(turn));
  }

  /** The stored body of a position. One that is not saved lets others go on until every saved position is matched. */
  async settle<B>(path: string, { isSaved, body }: Taken<B>): Promise<B> {
    if (!isSaved && !this.replay.isCaughtUp) {
      const turn = new Promise<void>(begin => {
        this.add({ path, isSaved, begin });
      });
      this.rest(path);
      await unlessAborted(turn, this.replay.signal);
    }
    return unlessAborted(body, this.replay.signal);
  }

  #pass() {
    const next = this.#waiting.find(({ isSaved }) => isSaved || this.replay.isCaughtUp);
    if (next) {
      if (this.replay.isCaughtUp) {
        this.#beginEarly(next);
      }
      this.#waiting.splice(this.#waiting.indexOf(next), 1);
      this.resume(next.path);
      next.begin();
    } else {
      this.replay.expectAllMatched();
    }
  }

  /** All that comes before these calls in the run has ended, and the caller issues nothing until it has an answer. */
  #beginEarly({ path, early }: Turn) {
    const caller = callerOf(path);
    for (const turn of this.#waiting.slice(0, early?.places ?? 0)) {
      if (!turn.early || callerOf(turn.path) !== caller) {
        return;
      }
      turn.early.begin();
    }
  }
}
