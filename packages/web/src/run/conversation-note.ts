import type { Call } from "../trace/call-tree.js";

/** Why an inference call shows no conversation, or nothing when it has one or is no inference call. */
export function noConversation(call: Call): string | undefined {
  if (call.driver !== "inference" || call.messages.length > 0) {
    return undefined;
  }
  if (call.hidesConversation) {
    return "Not shown: the settings have to capture conversations when a run starts, and still when it is looked at.";
  }
  if (call.incomplete) {
    return "Not known: something of this call is missing.";
  }
  return call.status === "running" ? "None so far: the model was not asked yet." : "None: the model was not asked.";
}
