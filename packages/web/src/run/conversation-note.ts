import type { Call } from "../trace/call-tree.js";

/**
 * Why an inference call shows no conversation, as far as the trace tells; undefined when it has one or is no inference
 * call. A test run records every conversation of a call that runs; any other run only when the settings set
 * `server.captureConversation: true`, which the trace does not record.
 */
export function noConversation(call: Call, test: boolean): string | undefined {
  if (call.driver !== "inference" || call.messages.length > 0) {
    return undefined;
  }
  if (call.mode === "pinned" || call.mode === "mocked") {
    return "None: the test plan answered this call, so it never ran and the model was never asked.";
  }
  const kept = "outside a test run a conversation is kept only when the settings set server.captureConversation";
  if (call.status === "running") {
    return test ? "None recorded yet: the call has not sent its first prompt." : "None recorded so far: " + kept + ".";
  }
  if (test) {
    return "None: a test run records every conversation, so this call ended before its first prompt.";
  }
  return "Not recorded: " + kept + ", and the trace does not say whether it was set.";
}
