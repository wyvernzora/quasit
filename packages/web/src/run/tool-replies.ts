import type { ConversationMessage } from "@quasit/api";

import type { ToolReply } from "./conversation.js";

export const placeOf = (m: number, p: number) => String(m) + ":" + String(p);

/**
 * The replies of a conversation by the place of the call each answers, `<message>:<part>`: the nearest earlier call
 * with the reply's `callId` that has no reply yet, since a model can use one ID again. The tool messages that answer
 * no call are listed by their index.
 */
export function pairReplies(messages: readonly ConversationMessage[]) {
  const replies = new Map<string, ToolReply>();
  const stray = new Set<number>();
  const waiting = new Map<string, string[]>();
  messages.forEach((message, m) => {
    if (message.role === "assistant") {
      message.content.forEach((part, p) => {
        if (part.type === "toolCall") {
          waiting.set(part.id, [...(waiting.get(part.id) ?? []), placeOf(m, p)]);
        }
      });
    }
    if (message.role !== "tool") {
      return;
    }
    const callPlace = waiting.get(message.callId)?.pop();
    if (callPlace === undefined) {
      stray.add(m);
    } else {
      replies.set(callPlace, { text: message.text, isError: message.isError });
    }
  });
  return { replies, stray };
}
