import type { Message } from "../trace/call-tree.js";

import type { ToolReply } from "./conversation.js";

export const textOf = (value: unknown) => (typeof value === "string" ? value : "");
export const placeOf = (m: number, p: number) => String(m) + ":" + String(p);
export const recordOf = (value: unknown) =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/**
 * The replies of a conversation by the place of the call each answers, `<message>:<part>`: the nearest earlier call
 * with the reply's `callId` that has no reply yet, since a model can use one ID again. The tool messages that answer
 * no call are listed by their index.
 */
export function pairReplies(messages: readonly Message[]) {
  const replies = new Map<string, ToolReply>();
  const stray = new Set<number>();
  const waiting = new Map<string, string[]>();
  messages.forEach((message, m) => {
    if (message.role === "assistant" && Array.isArray(message.content)) {
      message.content.map(recordOf).forEach((part, p) => {
        if (part.type === "toolCall") {
          waiting.set(textOf(part.id), [...(waiting.get(textOf(part.id)) ?? []), placeOf(m, p)]);
        }
      });
    }
    if (message.role !== "tool") {
      return;
    }
    const callPlace = waiting.get(textOf(message.callId))?.pop();
    if (callPlace === undefined) {
      stray.add(m);
    } else {
      replies.set(callPlace, { text: textOf(message.text), isError: !!message.isError });
    }
  });
  return { replies, stray };
}
