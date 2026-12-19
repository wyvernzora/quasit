import { lazyStream, type Usage } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import { isProviderAuthFailure } from "./provider-auth.js";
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
    let unauthorized = false;
    send = (model, context, options) => {
      unauthorized = false;
      turn.checkDeadline();
      budget.checkFailure();
      const transform = options?.transformHeaders;
      const request = () =>
        stream(model, context, {
          ...options,
          onResponse(response, target) {
            // Codex can discard the HTTP status when converting the body to an error.
            unauthorized = response.status === 401;
            if (unauthorized) turn.providerAuthFailure?.();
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
            if (event.type === "error" && isProviderAuthFailure(message.errorMessage)) turn.providerAuthFailure?.();
            reportUsage(message.usage);
            budget.endMessage(JSON.stringify(message.content), 0);
          },
        },
        options?.signal,
      );
    };
    return {
      get unauthorized() {
        return unauthorized;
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
