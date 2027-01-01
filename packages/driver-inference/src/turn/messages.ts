import type { AssistantMessage, ImageContent, Message, TextContent, ToolResultMessage } from "@earendil-works/pi-ai";

import type { AssistantPart, ConversationMessage, JsonObject } from "@quasit/core";

import { attemptUsage } from "./usage.js";

// A stream can end while Pi is still building a tool call from partial JSON.
function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Project completed Pi messages without retaining thinking, signatures or transport diagnostics. */
export function assistantMessage(message: AssistantMessage): ConversationMessage {
  const content: AssistantPart[] = [];
  for (const block of message.content) {
    if (block.type === "text") {
      content.push({ type: "text", text: block.text });
    }
    if (block.type === "toolCall") {
      const args: unknown = block.arguments;
      const valid = isObject(args) && !block.argumentsError;
      content.push({
        type: "toolCall",
        id: block.id,
        name: block.name,
        arguments: valid ? args : {},
        ...(!valid && { malformed: true as const }),
      });
    }
  }
  return { role: "assistant", content, stopReason: message.stopReason, usage: attemptUsage(message.usage) };
}

export function toolMessage(message: ToolResultMessage): ConversationMessage {
  const text = textOf(message.content);
  return { role: "tool", callId: message.toolCallId, name: message.toolName, text, isError: message.isError };
}

const textOf = (content: string | readonly (TextContent | ImageContent)[]) =>
  typeof content === "string"
    ? content
    : content
        .filter(block => block.type === "text")
        .map(block => block.text)
        .join("");

/** A message of a recorded request, or a recorded response, as the history of a conversation has it. */
export function conversationMessage(recorded: JsonObject): ConversationMessage {
  const message = recorded as unknown as Message;
  switch (message.role) {
    case "system":
    case "user":
      return { role: message.role, text: textOf(message.content) };
    case "assistant":
      return assistantMessage(message);
    case "toolResult":
      return toolMessage(message);
  }
}
