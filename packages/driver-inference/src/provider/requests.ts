import type { Usage } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import type { Budget } from "../turn/budget.js";
import type { ModelRecorder } from "../driver/recorder.js";
import type { Turn } from "../driver/runtime.js";

import { inspectError, type Observation, type Stream } from "./observation.js";
import { sendObserved } from "./send.js";

/** The model runtime as one session sees it. */
function sessionView(shared: ModelRuntime, currentSend: () => Stream, isRecorded: boolean) {
  return new Proxy(shared, {
    get(target, key): unknown {
      if (key === "streamSimple") {
        return currentSend();
      }
      // Pi asks before a prompt. A saved answer needs no credentials, and a request that is sent fails without them.
      if (key === "hasConfiguredAuth" && isRecorded) {
        return () => true;
      }
      const value: unknown = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/**
 * Pi uses its agent stream function’s identity to decide who resolves OAuth credentials,
 * so interception happens on the session’s view of the model runtime.
 */
export function sessionRequests(shared: ModelRuntime, recorder?: ModelRecorder) {
  const stream = shared.streamSimple.bind(shared);
  const recording = recorder && { recorder, nextAttempt: 0 };
  let send = stream;
  const modelRuntime = sessionView(shared, () => send, recorder !== undefined);

  function observe(turn: Turn, budget: Budget, reportUsage: (usage: Usage) => void) {
    const observation: Observation = {
      turn,
      budget,
      reportUsage,
      stream,
      compacting: false,
      failure: undefined,
      recording,
    };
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
