import type { IssuedCall } from "../bind/tools.js";
import type { RunBudget } from "../budget/run.js";
import type { Spending, TaskCalls } from "../invocation/execute.js";
import type { DriverRequest } from "../invocation/interface.js";
import type { JsonObject } from "../json.js";
import { snapshotJson } from "../snapshot-json.js";
import type { TokenUsage } from "../token-usage.js";

import type { CallQueue } from "./call-queue.js";
import { unstarted } from "./called-task.js";
import { deliver, outcomeOf } from "./outcome.js";
import type { RequestResult } from "./port.js";
import { cancelled, stopOf, unlessAborted } from "./replay.js";
import type { Turns } from "./turns.js";

type Send = (issued: IssuedCall) => Promise<JsonObject>;

/** Where the requests of a task's driver have their turns. */
interface Asking {
  readonly turns: Turns;
  readonly budget: RunBudget;
  readonly queue: CallQueue;
  /** The place of what the task issues next. */
  readonly nextPath: () => string;
}

/** What a task's driver asks for itself. Each request takes its positions when it is made, among the task's calls. */
export function driverRequests({
  turns,
  budget,
  queue,
  nextPath,
}: Asking): Required<Pick<TaskCalls, "ask" | "spending">> {
  const { deadline } = budget;
  let asked: Asked | undefined;
  return {
    ask(request, send) {
      if (deadline.signal.aborted) {
        return Promise.reject(stopOf(deadline) ?? cancelled());
      }
      const { end, ...place } = (asked = openAsk(turns, nextPath(), request, budget));
      const answer = async () => deliver(await end(send));
      const cancel = () => end(() => Promise.reject(unstarted(budget)));
      const queued = queue.add({ ...place, answer, cancel });
      const reply = unlessAborted(queued, deadline.signal, () => stopOf(deadline));
      reply.catch(() => undefined);
      queue.reportDrained();
      return reply;
    },
    spending: {
      reserved: () => asked?.spending.reserved(),
      used: usage => asked?.spending.used(usage),
    },
  };
}

/** A request that has its two positions. */
interface Asked {
  readonly path: string;
  /** The journal holds its answer. */
  readonly isSaved: boolean;
  readonly spending: Spending;
  /** End it with what `send` resolves with, or with what the journal holds of it. */
  readonly end: (send: Send) => Promise<RequestResult>;
}

/** Take the positions of a request and of its answer. `send` runs inside the write of the answer. */
function openAsk(turns: Turns, path: string, { target, input }: DriverRequest, budget: RunBudget): Asked {
  // A copy, since the driver can change what it gave.
  const { data } = snapshotJson(input);
  const place = { path, subject: { target, leaf: true as const, input: data } };
  const turn = Promise.withResolvers<() => Promise<JsonObject>>();
  const spent: { requests: number; usage?: TokenUsage } = { requests: 0 };
  let effect: Promise<unknown> | undefined;
  const ask = turns.replay.take({ ...place, kind: "ask" }, () => Promise.resolve(data));
  const answer = turns.replay.take({ ...place, kind: "answer" }, async () => {
    const ending = outcomeOf(await turn.promise);
    effect = ending;
    return { ...(await ending), ...spent };
  });
  const end: Asked["end"] = async send => {
    try {
      const { at } = await turns.settle(path, ask);
      turn.resolve(() => send({ path, at }));
      const result = await turns.settle(path, answer);
      if (answer.isSaved) {
        spendAgain(result, budget);
      }
      return result;
    } finally {
      // An evaluation that stopped leaves the write unsettled, but what was sent may still be under way.
      await effect;
    }
  };
  const spending: Spending = {
    reserved: () => {
      spent.requests = 1;
    },
    used: usage => {
      spent.usage = { ...usage };
    },
  };
  return { path, isSaved: answer.isSaved, spending, end };
}

/** Take what a saved answer took. A limit that this passes ends the task as it did then. */
function spendAgain({ requests, usage }: RequestResult, budget: RunBudget) {
  try {
    if (requests > 0) {
      budget.reserveModelRequest();
    }
    if (usage) {
      budget.usage(usage);
    }
  } catch {
    // The saved answer says how the request ended.
  }
}
