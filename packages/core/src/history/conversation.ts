import type { JsonObject } from "../json.js";
import { snapshotJson } from "../snapshot-json.js";
import type { TokenUsage } from "../token-usage.js";

import type { RunOutcome, RunSummary } from "./trace.js";

/** Preserve narration and tool requests in the order the assistant emitted them. */
export type AssistantPart =
  | { type: "text"; text: string }
  | { type: "toolCall"; id: string; name: string; arguments: JsonObject; malformed?: true };

/** Model-visible exchanges only. A request does not imply that its tool ran. */
export type ConversationMessage =
  | { role: "system" | "user"; text: string }
  | { role: "assistant"; content: AssistantPart[]; stopReason: string; usage?: TokenUsage }
  | { role: "tool"; callId: string; name: string; text: string; isError: boolean };

function copyPart(part: AssistantPart): AssistantPart {
  if (part.type === "text") {
    return { ...part };
  }
  try {
    return { ...part, arguments: snapshotJson(part.arguments).data };
  } catch {
    // The call itself is refused. Its message must not fail the task that made it.
    return { ...part, arguments: {}, malformed: true };
  }
}

/** A detached copy. Arguments that are not JSON data are recorded as malformed ones are, without their value. */
export function copyMessage(message: ConversationMessage): ConversationMessage {
  return structuredClone(
    message.role === "assistant" ? { ...message, content: message.content.map(copyPart) } : message,
  );
}

export type RecordedMessage = ConversationMessage & { at: number };

export interface Conversation {
  runId: string;
  invocationId: string;
  runStatus: RunSummary["status"];
  status: RunOutcome | "unfinished";
  error?: string;
  incompleteTail?: boolean;
  /** Trace order, including partial conversations from interrupted invocations. */
  messages: RecordedMessage[];
}
