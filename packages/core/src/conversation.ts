import type { JsonObject } from "./json.js";
import type { RunOutcome, RunSummary } from "./run-trace.js";
import type { TokenUsage } from "./token-usage.js";

/** Preserve narration and tool requests in the order the assistant emitted them. */
export type AssistantPart =
  | { type: "text"; text: string }
  | { type: "toolCall"; id: string; name: string; arguments: JsonObject; malformed?: true };

/** Model-visible exchanges only. A request does not imply that its tool ran. */
export type ConversationMessage =
  | { role: "system" | "user"; text: string }
  | { role: "assistant"; content: AssistantPart[]; stopReason: string; usage?: TokenUsage }
  | { role: "tool"; callId: string; name: string; text: string; isError: boolean };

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
