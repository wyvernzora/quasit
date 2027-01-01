import type {
  AssistantMessage,
  JsonObject,
  JsonValue,
  TextContent,
  ThinkingContent,
  ToolCall,
  Usage,
} from "@earendil-works/pi-ai";

import { codes, QuasitError } from "@quasit/core";

type Block = TextContent | ThinkingContent | ToolCall;

/** One finished response of a model, as JSON data. All of it is private: signatures and arguments hold model data. */
export type RecordedResponse = Pick<
  AssistantMessage,
  | "role"
  | "api"
  | "provider"
  | "model"
  | "responseModel"
  | "responseId"
  | "providerThinkingLevel"
  | "thinkingLevel"
  | "timestamp"
  | "endTurn"
> & {
  durationMs: number;
  stopReason: "stop" | "length" | "toolUse" | "error" | "aborted";
  content: Block[];
  usage: Usage;
};

/** Whatever clones or encodes a record recurses into it, and the stack bounds how deep that can go. */
const maxNesting = 256;

const failures = {
  order: "Model stream sent an event out of order",
  incomplete: "Model stream ended without a terminal event",
  unsupported: "Model stream ended with a response that is not finished",
  limit: "Model response exceeded its size bounds",
  invalid: "Model response is not valid",
  source: "Model stream failed",
};

export type FailureReason = keyof typeof failures;

/** Holds no text of the provider or the model, and no cause that would. */
export class ResponseError extends QuasitError {
  readonly reason: FailureReason;

  constructor(reason: FailureReason) {
    super(reason === "limit" ? codes.limit : codes.provider, failures[reason]);
    this.reason = reason;
  }
}

type Kind = "string" | "number" | "boolean";
type Fields<T> = { readonly [K in keyof T]?: Kind | `${Kind}?` };

/** Copy the named scalar fields and nothing else. A `?` marks a field that may be absent, or null. */
function pick<T extends object, const F extends Fields<T>>(source: T, fields: F) {
  const picked: Record<string, unknown> = {};
  for (const [key, kind] of Object.entries(fields) as [string, string][]) {
    const value: unknown = Reflect.get(source, key);
    if ((value === undefined || value === null) && kind.endsWith("?")) {
      continue;
    }
    if (typeof value !== kind.replace("?", "") || (typeof value === "number" && !Number.isFinite(value))) {
      throw new ResponseError("invalid");
    }
    picked[key] = value;
  }
  return picked as Pick<T, keyof T & keyof F>;
}

function isPlainObject(value: unknown): value is object {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** JSON.stringify would drop or replace what is not JSON data, so that is refused first. */
function copyJson(value: unknown, depth: number): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (depth > maxNesting) {
    throw new ResponseError("limit");
  }
  if (Array.isArray(value)) {
    return Array.from<unknown, JsonValue>(value, member => copyJson(member, depth + 1));
  }
  if (isPlainObject(value)) {
    return copyObject(value, depth);
  }
  throw new ResponseError("invalid");
}

// Object.fromEntries keeps a member named `__proto__`, which an assignment would lose.
function copyObject(value: object, depth: number): JsonObject {
  return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, copyJson(member, depth + 1)]));
}

function projectCall(call: ToolCall, interrupted: boolean): ToolCall {
  const picked = pick(call, {
    type: "string",
    id: "string",
    name: "string",
    thoughtSignature: "string?",
    namespace: "string?",
    argumentsError: "string?",
  });
  const args: unknown = call.arguments;
  if (isPlainObject(args)) {
    return { ...picked, arguments: copyObject(args, 1) };
  }
  if (picked.argumentsError) {
    return { ...picked, arguments: {} };
  }
  if (interrupted) {
    return { ...picked, arguments: {}, argumentsError: "The response ended before the arguments were complete" };
  }
  throw new ResponseError("invalid");
}

function projectBlock(block: Block, interrupted: boolean): Block {
  switch (block.type) {
    case "text":
      return pick(block, { type: "string", text: "string", textSignature: "string?" });
    case "thinking":
      return pick(block, {
        type: "string",
        thinking: "string",
        thinkingSignature: "string?",
        redacted: "boolean?",
      });
    case "toolCall":
      return projectCall(block, interrupted);
    default:
      throw new ResponseError("invalid");
  }
}

/** Pi can omit counts its type requires. They stay absent, so that a reader can tell them from zero. */
function projectUsage(usage: Usage): Usage {
  return {
    ...pick(usage, {
      input: "number?",
      output: "number?",
      cacheRead: "number?",
      cacheWrite: "number?",
      cacheWrite1h: "number?",
      reasoning: "number?",
      imageOutput: "number?",
      totalTokens: "number?",
    }),
    cost: pick(usage.cost, {
      input: "number?",
      output: "number?",
      cacheRead: "number?",
      cacheWrite: "number?",
      total: "number?",
      totalFromProvider: "boolean?",
    }),
  };
}

/** Name every field that is kept: a provider's message can also hold raw errors, diagnostics and transport data. */
export function projectResponse(
  message: AssistantMessage,
  stopReason: RecordedResponse["stopReason"],
): RecordedResponse {
  const role: unknown = message.role;
  if (role !== "assistant" || !Array.isArray(message.content)) {
    throw new ResponseError("invalid");
  }
  const interrupted = stopReason === "error" || stopReason === "aborted";
  const { durationMs = 0, ...picked } = pick(message, {
    role: "string",
    api: "string",
    provider: "string",
    model: "string",
    responseModel: "string?",
    responseId: "string?",
    providerThinkingLevel: "string?",
    thinkingLevel: "string?",
    timestamp: "number",
    durationMs: "number?",
    endTurn: "boolean?",
  });
  return {
    ...picked,
    // Without one, Pi times the replay if its clock has not passed the timestamp.
    durationMs,
    stopReason,
    content: Array.from(message.content, block => projectBlock(block, interrupted)),
    usage: projectUsage(message.usage),
  };
}
