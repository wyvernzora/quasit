import type { Usage } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import type { Budget } from "../turn/budget.js";
import type { Turn } from "../driver/runtime.js";

import { inspectError, type Observation } from "./observation.js";
import { sendObserved } from "./send.js";

/**
 * Pi uses its agent stream function’s identity to decide who resolves OAuth credentials,
 * so interception happens on the session’s view of the model runtime.
 */
export function sessionRequests(shared: ModelRuntime) {
  const stream = shared.streamSimple.bind(shared);
  let send = stream;
  const modelRuntime = new Proxy(shared, {
    get(target, key): unknown {
      if (key === "streamSimple") {
        return send;
      }
      const value: unknown = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  function observe(turn: Turn, budget: Budget, reportUsage: (usage: Usage) => void) {
    const observation: Observation = { turn, budget, reportUsage, stream, compacting: false, failure: undefined };
    send = (model, context, options) => sendObserved(observation, model, context, options);
    return {
      inspectError: (message: unknown) => {
        inspectError(observation, message);
      },
      get failure() {
        return observation.failure;
      },
      setCompacting(value: boolean) {
        observation.compacting = value;
      },
      restore() {
        send = stream;
      },
    };
  }
  return { modelRuntime, observe };
}

export type SessionRequests = ReturnType<typeof sessionRequests>;
