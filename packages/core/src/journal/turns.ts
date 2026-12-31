import { type Replay, type Taken, unlessAborted } from "./replay.js";

/** Something that waits to go on, at the place of its call in the run. */
export interface Turn {
  readonly path: string;
  /** What it needs next is in the journal, so it may go on before every saved position is matched. */
  readonly isSaved: boolean;
  begin(): void;
}

/** The order in which calls were issued, a task's own calls coming right after it. */
const { compare } = new Intl.Collator("en", { numeric: true });

/**
 * Lets one call of a run go on at a time. Once every call and task that was going on rests, the oldest that may go on
 * has its turn. Nothing new starts while a saved position is unmatched, so calls that need nothing new go first until
 * then. If there are none, nothing can reach what is left.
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
    const before = this.#waiting.findLastIndex(({ path }) => compare(path, turn.path) < 0);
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
      this.#waiting.splice(this.#waiting.indexOf(next), 1);
      this.resume(next.path);
      next.begin();
    } else {
      this.replay.expectAllMatched();
    }
  }
}
