import type { TaskLimits, Contract } from "../task/manifest.js";
import type { ConversationMessage } from "../history/conversation.js";
import type { JsonObject } from "../json.js";
import type { IssuedCall } from "../bind/tools.js";
import type { TokenUsage } from "../token-usage.js";

/** Authored contracts always use the strict subset. Only host code can select the foreign tier. */
export type SchemaTier = "strict" | "foreign";

export interface HostTool {
  readonly contract: Contract;
  /** What runs the tool, such as "mcp". A trace shows it as it shows a task's driver. Defaults to "host". */
  readonly driver?: string;
  /** Use "foreign" for schemas published by a third-party server. Defaults to "strict". */
  readonly schemaTier?: SchemaTier;
  /** The tool's own claim that it only reads, which a trace shows. Nothing enforces it. Only `true` counts. */
  readonly readOnly?: true;
  /** The tool asks a person and answers with what they said. Nothing records it. Only `true` counts. */
  readonly asksPerson?: true;
  execute(input: JsonObject, signal: AbortSignal): Promise<JsonObject>;
}

/** Usage is an incremental report for one local attempt, including failed attempts. */
export type DriverEvent =
  { type: "progress"; text: string } | { type: "retry"; reason: string } | { type: "usage"; usage: TokenUsage };

/** Something that a driver asks for itself and not for its task, such as an answer of a model. */
export interface DriverRequest {
  /** Names what is asked, for whoever reads the journal. */
  readonly target: string;
  /** What is recorded of the request. It has no member `at`, which is where the journal puts the time. */
  readonly input: JsonObject;
}

/** Engine-owned handle scoped to one execution. Guests see only the granted tools. */
export interface Invocation {
  readonly signal: AbortSignal;
  readonly limits: Readonly<TaskLimits>;
  /**
   * The time for a driver that fixes its task's clock, in whole milliseconds since the epoch. For a journalled task it
   * is when its call was issued, which can be long before the task starts. Absent, the driver takes the current time.
   */
  readonly startedAt?: number;
  readonly tools: readonly (Contract & Pick<HostTool, "schemaTier" | "asksPerson">)[];
  readonly call: (alias: string, input: JsonObject) => Promise<JsonObject>;
  /**
   * Present only when the run is evaluated against a journal, which then answers a call only after this report: the
   * driver has issued every call it can, and neither issues another nor returns until it gets a reply. It reports
   * again after each reply, and must not report while it is returning. A report while none of its calls is unanswered
   * changes nothing.
   */
  readonly drained?: () => void;
  /**
   * Present only when the run is evaluated against a journal, which records the request and then its answer. `send` is
   * called at most once, when the request has its turn, and not at all if the answer is saved. It gets the request's own
   * place in the run. What it uses is to be told by `reserveModelRequest` and by a `usage` event before it settles. The
   * driver has no other call or request unanswered then, and need not report that it is drained.
   */
  readonly ask?: (request: DriverRequest, send: (issued: IssuedCall) => Promise<JsonObject>) => Promise<JsonObject>;
  /** Present only when the engine requested a full conversation. */
  recordMessage?(message: ConversationMessage): void;
  /** Reserve one provider attempt, including retries and context summaries. */
  reserveModelRequest?(): void;
  /** Progress and accounting never supply the invocation result. */
  emit(event: DriverEvent): void;
}
