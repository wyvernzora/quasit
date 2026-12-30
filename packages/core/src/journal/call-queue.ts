import type { JsonObject } from "../json.js";

import type { Turn, Turns } from "./turns.js";

export interface PendingCall extends Pick<Turn, "isSaved" | "path"> {
  readonly answer: () => Promise<JsonObject>;
  /** End the call without an effect, since its caller has ended. One that was refused before keeps its refusal. */
  readonly cancel: () => Promise<unknown>;
}

/** The calls of the task at `path`, each waiting for its turn in the run. */
export function callQueue(path: string, turns: Turns) {
  const waiting = new Set<PendingCall & Turn>();
  const underway = new Set<Promise<unknown>>();

  function start<T>(call: PendingCall, work: () => Promise<T>) {
    turns.resume(call.path);
    const ended = work().finally(() => {
      underway.delete(ended);
      // Before the reply arrives, since the driver may report again as soon as it does.
      turns.resume(path);
      turns.rest(call.path);
    });
    underway.add(ended);
    return ended;
  }

  return {
    add(call: PendingCall): Promise<JsonObject> {
      const reply = Promise.withResolvers<JsonObject>();
      const begin = () => {
        waiting.delete(turn);
        reply.resolve(start(call, call.answer));
      };
      const turn = { ...call, begin };
      waiting.add(turn);
      turns.add(turn);
      return reply.promise;
    },
    /** The driver waits for a reply. Without an unanswered call it cannot, and the report is void. */
    drained() {
      if (waiting.size + underway.size > 0) {
        turns.rest(path);
      }
    },
    /** Resolves once every call has ended. Those that never began end without an effect, in the order they were issued. */
    drain: async () => {
      turns.withdraw(waiting);
      await allEnded(underway, path, turns);
      for (const turn of waiting) {
        void start(turn, turn.cancel);
        await allEnded(underway, path, turns);
      }
    },
  };
}

/** The task rests meanwhile, and again after each call that ends, so that the others have their turns. Never rejects. */
async function allEnded(underway: ReadonlySet<Promise<unknown>>, path: string, turns: Turns) {
  while (underway.size > 0) {
    turns.rest(path);
    await Promise.allSettled([Promise.race(underway)]);
  }
}
