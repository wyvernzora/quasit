import {
  type Context,
  type JsonValue,
  type Message,
  type SimpleStreamOptions,
  toToolDeclaration,
} from "@earendil-works/pi-ai";

import { projectResponse, ResponseError } from "./response.js";

/** One request to a model as JSON data. Two requests that ask the model the same are deeply equal. All of it is private. */
export interface ModelRequest {
  /** The path of the invocation that makes the request. */
  path: string;
  /** Its number among the requests of that invocation, from zero. Summaries, repairs and retries count too. */
  attempt: number;
  provider: string;
  model: string;
  /** Whether it asks for a summary of the conversation. */
  summary: boolean;
  /** Only what the caller supplied: a default that the provider fills in is not here. */
  options: Record<string, JsonValue>;
  systemPrompt?: string;
  tools?: JsonValue[];
  messages: JsonValue[];
}

/** Name every field the model can see: a message also holds times and host details, which differ in a later run. */
function visibleContent(message: Message) {
  switch (message.role) {
    case "system": {
      const { role, content, sections, toolsAdded, toolsRemoved } = message;
      return {
        role,
        content,
        // As a list, because Pi renders them in their order.
        sections: sections && Object.entries(sections),
        toolsAdded: toolsAdded?.map(toToolDeclaration),
        toolsRemoved,
      };
    }
    case "user":
      return { role: message.role, content: message.content };
    case "assistant": {
      if (message.stopReason === "pending" || message.stopReason === "deferred") {
        throw new ResponseError("unsupported");
      }
      // What a provider reads of an answer to go on from it, with its ids and signatures.
      const answer = projectResponse(message, message.stopReason);
      return { ...answer, timestamp: undefined, durationMs: undefined, usage: undefined };
    }
    case "toolResult": {
      const { role, toolCallId, toolName, content, isError } = message;
      return { role, toolCallId, toolName, content, isError };
    }
  }
}

/** Name every option that changes the answer. The others hold credentials, callbacks, or how the request is sent. */
function visibleOptions(options: SimpleStreamOptions = {}) {
  const { reasoning, thinkingBudgets, toolChoice, temperature, samplingParams, maxTokens } = options;
  return { reasoning, thinkingBudgets, toolChoice, temperature, samplingParams, maxTokens };
}

type Place = Pick<ModelRequest, "path" | "attempt" | "provider" | "model" | "summary">;

/** Pi goes on to change its messages, so what is returned shares nothing with them. */
export function modelRequest(place: Place, context: Context, options?: SimpleStreamOptions): ModelRequest {
  const { systemPrompt, tools, messages } = context;
  const request = {
    ...place,
    options: visibleOptions(options),
    systemPrompt,
    tools: tools?.map(toToolDeclaration),
    messages: messages.map(visibleContent),
  };
  return JSON.parse(JSON.stringify(request)) as ModelRequest;
}
