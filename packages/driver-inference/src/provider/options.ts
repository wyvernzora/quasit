import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import type { providerAttempt } from "./attempt.js";
import { codexErrors, type ProviderFailure } from "./codex-errors.js";

type StreamOptions = Parameters<ModelRuntime["streamSimple"]>[2];

export interface Attempt {
  options: StreamOptions;
  codex: boolean;
  reservation: ReturnType<typeof providerAttempt> | undefined;
  transform: NonNullable<StreamOptions>["transformHeaders"];
  checkDeadline: () => void;
  record: (failure: ProviderFailure | undefined) => void;
}

export function attemptOptions(attempt: Attempt): NonNullable<StreamOptions> {
  const { options, codex, reservation, transform, checkDeadline, record } = attempt;
  return {
    ...options,
    // Keep retries in Pi's observable agent and summary loops.
    ...(reservation && { maxRetries: 0 }),
    // Codex can resend a dropped WebSocket request over SSE even with retries disabled.
    ...(reservation && codex && { transport: "sse" }),
    ...(codex && codexErrors(options, record)),
    onResponse(response, target) {
      if (!codex) {
        record(response.status === 401 ? "auth" : undefined);
      }
      return options?.onResponse?.(response, target);
    },
    async transformHeaders(headers) {
      const result = transform ? await transform(headers) : headers;
      // Credential refresh and request preparation can also consume the deadline.
      checkDeadline();
      options?.signal?.throwIfAborted();
      reservation?.reserve();
      return result;
    },
  };
}
