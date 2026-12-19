import { lazyStream, type Usage } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import { isProviderAuthFailure } from "./provider-auth.js";
import { codexErrors, type ProviderFailure } from "./codex-errors.js";
import type { Budget } from "./budget.js";
import type { Turn } from "./runtime.js";

/**
 * Observe provider attempts for one session while sharing the underlying runtime.
 * Pi uses its agent stream function’s identity to decide who resolves OAuth credentials,
 * so interception happens on the session’s view of the model runtime.
 */
export function sessionRequests(shared: ModelRuntime) {
  const stream = shared.streamSimple.bind(shared);
  let send = stream;
  const modelRuntime = new Proxy(shared, {
    get(target, key): unknown {
      if (key === "streamSimple") return send;
      const value: unknown = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  function observe(turn: Turn, budget: Budget, reportUsage: (usage: Usage) => void) {
    let compacting = false;
    let failure: ProviderFailure | undefined;
    function record(category: ProviderFailure | undefined) {
      failure = category;
      if (failure === "auth") turn.providerAuthFailure?.();
    }
    // Pi also emits credential failures before dispatch. Only interpret flattened
    // messages when the adapter hasn't already classified the provider response.
    function inspectError(message: unknown) {
      if (!failure && isProviderAuthFailure(message)) record("auth");
    }
    send = (model, context, options) => {
      failure = undefined;
      const codex = model.api === "openai-codex-responses";
      turn.checkDeadline();
      budget.checkFailure();
      const transform = options?.transformHeaders;
      const request = () =>
        stream(model, context, {
          ...options,
          ...(codex && codexErrors(options, record)),
          onResponse(response, target) {
            if (!codex) record(response.status === 401 ? "auth" : undefined);
            return options?.onResponse?.(response, target);
          },
          async transformHeaders(headers) {
            const result = transform ? await transform(headers) : headers;
            // Credential refresh and request preparation can also consume the deadline.
            turn.checkDeadline();
            return result;
          },
        });
      if (!compacting) {
        budget.beginRequest();
        return request();
      }

      // Pi consumes only result() for summaries. Observe each attempt before
      // Pi discards failed attempts or combines multiple successful summaries.
      budget.requireTurn();
      return lazyStream(
        model,
        () => Promise.resolve(request()),
        {
          onEvent(event) {
            if ("delta" in event && !budget.failure) budget.stream(event.delta);
            if (event.type !== "done" && event.type !== "error") return;
            const message = event.type === "done" ? event.message : event.error;
            if (event.type === "error") inspectError(message.errorMessage);
            reportUsage(message.usage);
            budget.endMessage(JSON.stringify(message.content), 0);
          },
        },
        options?.signal,
      );
    };
    return {
      inspectError,
      get failure() {
        return failure;
      },
      setCompacting(value: boolean) {
        compacting = value;
      },
      restore() {
        send = stream;
      },
    };
  }
  return { modelRuntime, observe };
}

export type SessionRequests = ReturnType<typeof sessionRequests>;
