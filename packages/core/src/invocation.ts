import type { CellLimits, Contract } from "./cell.js";
import type { ConversationMessage } from "./conversation.js";
import type { JsonObject } from "./json.js";
import type { TokenUsage } from "./token-usage.js";

export interface HostTool {
  readonly contract: Contract;
  execute(input: JsonObject, signal: AbortSignal): Promise<JsonObject>;
}

/** Usage is an incremental report for one local attempt, including failed attempts. */
export type RuntimeEvent =
  { type: "progress"; text: string } | { type: "retry"; reason: string } | { type: "usage"; usage: TokenUsage };

/** Supervisor-owned handle scoped to one execution. Guests see only the granted tools. */
export interface Invocation {
  readonly signal: AbortSignal;
  readonly limits: Readonly<CellLimits>;
  readonly tools: readonly Contract[];
  readonly call: (alias: string, input: JsonObject) => Promise<JsonObject>;
  /** Present only when the supervisor requested a full conversation. */
  recordMessage?(message: ConversationMessage): void;
  /** Reserve one provider attempt, including retries and context summaries. */
  reserveModelRequest?(): void;
  /** Progress and accounting never supply the invocation result. */
  emit(event: RuntimeEvent): void;
}
