import { lazyStream, type Usage } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import { providerAttempt } from "./provider-attempt.js";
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
      const attempt = turn.invocation && providerAttempt(turn.invocation, budget);
      const transform = options?.transformHeaders;
      const request = () =>
        stream(model, context, {
          ...options,
          // Keep retries in Pi's observable agent and summary loops.
          ...(attempt && { maxRetries: 0 }),
          // Codex can resend a dropped WebSocket request over SSE even with retries disabled.
          ...(attempt && codex && { transport: "sse" }),
          ...(codex && codexErrors(options, record)),
          onResponse(response, target) {
            if (!codex) record(response.status === 401 ? "auth" : undefined);
            return options?.onResponse?.(response, target);
          },
          async transformHeaders(headers) {
            const result = transform ? await transform(headers) : headers;
            // Credential refresh and request preparation can also consume the deadline.
            turn.checkDeadline();
            attempt?.reserve();
            return result;
          },
        });
      const summary = compacting;
      if (summary) budget.requireTurn();
      else budget.beginRequest();
      if (!summary && !attempt) return request();

      // Observe terminal events before Pi combines summaries or discards failed attempts.
      return lazyStream(
        model,
        () => Promise.resolve(request()),
        {
          onEvent(event) {
            if (summary && "delta" in event && !budget.failure) budget.stream(event.delta);
            if (event.type !== "done" && event.type !== "error") return;
            const message = event.type === "done" ? event.message : event.error;
            attempt?.report(message.usage);
            if (!summary) return;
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
