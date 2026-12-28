import type { StreamOptions } from "@earendil-works/pi-ai";

import { hasAuthCode } from "./auth.js";

export type ProviderFailure = "auth" | "model" | "other";

function classify(value: unknown): ProviderFailure | undefined {
  if (hasAuthCode(value)) {
    return "auth";
  }
  if (value === "model_not_found") {
    return "model";
  }
  if (!value || typeof value !== "object") {
    return;
  }
  if (("code" in value && value.code === "model_not_found") || ("type" in value && value.type === "model_not_found")) {
    return "model";
  }
}

function classifyEnvelope(value: unknown): ProviderFailure {
  if (!value || typeof value !== "object") {
    return "other";
  }
  return classify(value) ?? ("error" in value ? classify(value.error) : undefined) ?? "other";
}

/**
 * Pi's Codex adapter can discard error codes when formatting an assistant message.
 * Keep only the failure category and leave provider responses intact for Pi's retries.
 */
export function codexErrors(
  options: StreamOptions | undefined,
  record: (failure: ProviderFailure | undefined) => void,
): Pick<StreamOptions, "fetch" | "onProviderStreamEvent"> {
  return {
    async fetch(input, init) {
      record(undefined);
      const response = await (options?.fetch ?? globalThis.fetch)(input, init);
      if (response.status === 401) {
        record("auth");
      } else if (response.status >= 400 && response.status < 500) {
        // The response hook only receives status and headers. Never read a successful stream here.
        const body: unknown = await response
          .clone()
          .json()
          .catch(() => undefined);
        record(classifyEnvelope(body));
      }
      return response;
    },
    onProviderStreamEvent(event, model) {
      if (event && typeof event === "object" && "type" in event) {
        if (event.type === "error") {
          record(classifyEnvelope(event));
        }
        if (event.type === "response.failed" && "response" in event) {
          record(classifyEnvelope(event.response));
        }
      }
      return options?.onProviderStreamEvent?.(event, model);
    },
  };
}
