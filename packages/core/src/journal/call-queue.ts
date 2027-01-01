import type { JsonObject } from "../json.js";

import { deliver } from "./outcome.js";
import type { CallOutcome } from "./port.js";
import type { Turn, Turns } from "./turns.js";

export interface PendingCall extends Omit<Turn, "begin"> {
  /** `leave` lets the caller go on with what the call of a task then ends with, while the task still stops. */
  readonly answer: (leave: () => void) => Promise<JsonObject>;
  /**
   * End the call, since its caller has ended. It has no effect, unless that was begun early, which is then waited for. One
   * that was refused before keeps its refusal.
   */
  readonly cancel: () => Promise<unknown>;
  /**
   * Of the call of a task that was stopped, or whose caller was: take all the closes that are left in it at once, its own
   * last, and answer how it ended. A call of a host tool has all its positions.
   */
  readonly stop?: () => CallOutcome;
}

interface Underway {
  readonly reply: Promise<unknown>;
  readonly leave: () => void;
}

/** The calls of the task at `path`, each waiting for its turn in the run. */
export class CallQueue {
  readonly #waiting = new Set<PendingCall & Turn>();
  /** Without those that were left. */
  readonly #underway = new Map<PendingCall, Underway>();
  #drained: Promise<void> | undefined;

  constructor(
    readonly path: string,
    readonly turns: Turns,
  ) {}

  add(call: PendingCall): Promise<JsonObject> {
    const reply = Promise.withResolvers<JsonObject>();
    const begin = () => {
      this.#waiting.delete(turn);
      reply.resolve(this.#start(call, call.answer));
    };
    const turn = { ...call, begin };
    this.#waiting.add(turn);
    this.turns.add(turn);
    return reply.promise;
  }

  /** The driver waits for a reply. Without an unanswered call it cannot, and the report is void. */
  reportDrained() {
    if (this.#waiting.size + this.#underway.size > 0) {
      this.turns.rest(this.path);
    }
  }

  /** Resolves once every call has ended or was left. The task issues no more. */
  drain() {
    this.#drained ??= this.#endCalls();
    return this.#drained;
  }

  /** Take the closes that are left in all calls, in the order in which they end, and begin to end them. */
  stop() {
    for (const { leave } of this.#underway.values()) {
      leave();
    }
    for (const turn of this.#waiting) {
      turn.stop?.();
    }
    void this.drain();
  }

  #start<T>(call: PendingCall, work: (leave: () => void) => Promise<T>) {
    this.turns.resume(call.path);
    const left = Promise.withResolvers<CallOutcome>();
    const leave = () => {
      if (!call.stop || !this.#underway.delete(call)) {
        return;
      }
      const outcome = call.stop();
      this.turns.leave(ended);
      this.turns.resume(this.path);
      left.resolve(outcome);
    };
    const ended = work(leave).finally(() => {
      // Before the reply arrives, since the driver may report again as soon as it does.
      if (this.#underway.delete(call)) {
        this.turns.resume(this.path);
      }
      // Of a call that was left only now, so that nothing new begins before it has ended.
      this.turns.rest(call.path);
    });
    const reply = Promise.race([ended, left.promise.then(deliver)]);
    this.#underway.set(call, { reply, leave });
    return reply;
  }

  /** Those that had no turn end in the order they were issued. */
  async #endCalls() {
    this.turns.withdraw(this.#waiting);
    await this.#allEnded();
    for (const turn of this.#waiting) {
      void this.#start(turn, turn.cancel);
      await this.#allEnded();
    }
  }

  /** The task rests meanwhile, and again after each call that ends, so that the others have their turns. Never rejects. */
  async #allEnded() {
    while (this.#underway.size > 0) {
      this.turns.rest(this.path);
      const replies = Array.from(this.#underway.values(), ({ reply }) => reply);
      await Promise.allSettled([Promise.race(replies)]);
    }
  }
}
