import {
  type AssistantMessage,
  type AssistantMessageEventStream,
  createAssistantMessageEventStream,
  type TextContent,
  type ThinkingContent,
  type ToolCall,
} from "@earendil-works/pi-ai";

import type { RecordedResponse } from "./response.js";

type Block = AssistantMessage["content"][number];

function pushBlock(stream: AssistantMessageEventStream, partial: AssistantMessage, block: Block) {
  const contentIndex = partial.content.length;
  if (block.type === "text") {
    const open: TextContent = { type: "text", text: "" };
    partial.content.push(open);
    stream.push({ type: "text_start", contentIndex, partial });
    if (block.text) {
      open.text = block.text;
      stream.push({ type: "text_delta", contentIndex, delta: block.text, partial });
    }
    partial.content[contentIndex] = block;
    stream.push({ type: "text_end", contentIndex, content: block.text, partial });
  } else if (block.type === "thinking") {
    // Redacted thinking is whole from its start, which Pi's event protocol allows.
    const open: ThinkingContent = block.redacted ? block : { type: "thinking", thinking: "" };
    partial.content.push(open);
    stream.push({ type: "thinking_start", contentIndex, partial });
    if (block.thinking && !block.redacted) {
      open.thinking = block.thinking;
      stream.push({ type: "thinking_delta", contentIndex, delta: block.thinking, partial });
    }
    partial.content[contentIndex] = block;
    stream.push({ type: "thinking_end", contentIndex, content: block.thinking, partial });
  } else {
    const open: ToolCall = { type: "toolCall", id: block.id, name: block.name, arguments: {} };
    partial.content.push(open);
    stream.push({ type: "toolcall_start", contentIndex, partial });
    // Malformed arguments are kept only inside `argumentsError`, and `{}` in their place would read as valid.
    if (!block.argumentsError) {
      open.arguments = block.arguments;
      stream.push({ type: "toolcall_delta", contentIndex, delta: JSON.stringify(block.arguments), partial });
    }
    partial.content[contentIndex] = block;
    stream.push({ type: "toolcall_end", contentIndex, toolCall: block, partial });
  }
}

function pushContent(stream: AssistantMessageEventStream, message: AssistantMessage) {
  const partial: AssistantMessage = { ...message, stopReason: "pending", content: [] };
  // Everything is queued before a consumer reads it, so the start needs a message that does not grow.
  stream.push({ type: "start", partial: { ...partial, content: [] } });
  for (const block of message.content) {
    pushBlock(stream, partial, block);
  }
}

/**
 * Make a new Pi stream of a recorded response, complete at once whether or not it is iterated. It has at most one delta
 * for each block, so its deltas are neither progress nor bytes the provider sent. Pi tells which errors to retry, or to
 * compact after, by their text, which is not recorded: `errorText` is that text for an interrupted response.
 */
export function replayResponse(response: RecordedResponse, errorText?: string): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream();
  const message: AssistantMessage = structuredClone(response);
  const reason = response.stopReason;
  if (reason === "error" || reason === "aborted") {
    if (errorText !== undefined) {
      message.errorMessage = errorText;
    }
    // An interrupted call must not look finished, so no event of its content is made.
    stream.push({ type: "error", reason, error: message });
  } else {
    pushContent(stream, message);
    stream.push({ type: "done", reason, message });
  }
  stream.end(message);
  return stream;
}
