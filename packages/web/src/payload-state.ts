import type { Call, Payload } from "./trace.js";

/**
 * What a call's input or output shows, each told apart: a value recorded, with the paths the capture policy hid in it;
 * a value hidden whole; nothing recorded; or no output, because the call failed, was cancelled or has not finished.
 */
export type PayloadState =
  | { readonly kind: "value"; readonly value: unknown; readonly hidden: readonly (readonly string[])[] }
  | { readonly kind: "redacted" }
  | { readonly kind: "absent" }
  | { readonly kind: "none"; readonly why: "failed" | "cancelled" | "running" | "unfinished" };

function recorded(payload: Payload | undefined): PayloadState {
  if (payload === undefined) return { kind: "absent" };
  if (payload.redacted) return { kind: "redacted" };
  if (!("value" in payload)) return { kind: "absent" };
  return { kind: "value", value: payload.value, hidden: payload.redactedPaths ?? [] };
}

/** What a call's input shows. */
export const inputState = (call: Call) => recorded(call.input);

/** What a call's output shows: only a call that succeeded has one. */
export function outputState(call: Call): PayloadState {
  return call.status === "succeeded" ? recorded(call.output) : { kind: "none", why: call.status };
}

/** How each state reads, for its label. */
export function stateLabel(state: PayloadState): string {
  switch (state.kind) {
    case "value":
      return state.hidden.length ? "Recorded, with fields the capture policy hid" : "Recorded";
    case "redacted":
      return "Redacted: the capture policy hid the whole value";
    case "absent":
      return "Not recorded";
    case "none":
      return {
        failed: "No output: the call failed",
        cancelled: "No output: the call was cancelled",
        running: "No output yet: the call is running",
        unfinished: "No output: the call never finished",
      }[state.why];
  }
}
