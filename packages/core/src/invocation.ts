import type { TaskLimits, Contract } from "./task.js";
import type { ConversationMessage } from "./conversation.js";
import type { JsonObject } from "./json.js";
import type { TokenUsage } from "./token-usage.js";

/** Authored contracts always use the strict subset. Only host code can select the foreign tier. */
export type SchemaTier = "strict" | "foreign";

export interface HostTool {
  readonly contract: Contract;
  /** What kind of tool this is. A trace shows it where a task shows its runtime. Defaults to "host". */
  readonly type?: string;
  /** Use "foreign" for schemas published by a third-party server. Defaults to "strict". */
  readonly schemaTier?: SchemaTier;
  execute(input: JsonObject, signal: AbortSignal): Promise<JsonObject>;
}

/** Usage is an incremental report for one local attempt, including failed attempts. */
export type RuntimeEvent =
  { type: "progress"; text: string } | { type: "retry"; reason: string } | { type: "usage"; usage: TokenUsage };

/** Engine-owned handle scoped to one execution. Guests see only the granted tools. */
export interface Invocation {
  readonly signal: AbortSignal;
  readonly limits: Readonly<TaskLimits>;
  readonly tools: readonly (Contract & Pick<HostTool, "schemaTier">)[];
  readonly call: (alias: string, input: JsonObject) => Promise<JsonObject>;
  /** Present only when the engine requested a full conversation. */
  recordMessage?(message: ConversationMessage): void;
  /** Reserve one provider attempt, including retries and context summaries. */
  reserveModelRequest?(): void;
  /** Progress and accounting never supply the invocation result. */
  emit(event: RuntimeEvent): void;
}
