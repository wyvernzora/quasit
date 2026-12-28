import type { Message } from "../trace/call-tree.js";

import { pairReplies, placeOf, recordOf, textOf } from "./tool-replies.js";

/** The tool an inference task's model calls with its answer, which the driver validates before it accepts it. */
export const submitTool = "submit_response";

/** What a tool call was answered with: the reply's text, and whether it was an error. */
export interface ToolReply {
  readonly text: string;
  readonly isError: boolean;
}

/**
 * A submission's fate: rejected, with the reply's text as the feedback the model was given; accepted as the answer;
 * or unanswered, when the conversation stops before its reply.
 */
export type Verdict = "rejected" | "accepted" | "unanswered";

export type Part =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "call";
      readonly id: string;
      readonly name: string;
      readonly arguments: unknown;
      readonly malformed: boolean;
      readonly reply: ToolReply | undefined;
      /** For a submission, its fate, and whether it corrects one rejected before it. */
      readonly verdict: Verdict | undefined;
      readonly correction: boolean;
    };

/** One entry of a conversation as shown: a prompt, a reply of the model with its calls answered, or anything else. */
export type Entry =
  | { readonly kind: "prompt"; readonly role: string; readonly text: string; readonly again: boolean }
  | { readonly kind: "reply"; readonly parts: readonly Part[]; readonly stopReason: string }
  | { readonly kind: "other"; readonly message: Message };

/**
 * A recorded conversation in trace order, with each tool reply paired to the call it answers. A reply that matches no
 * call stays an entry of its own. Every user prompt after the first was sent again because the model answered without
 * submitting. A submission after a rejected one, or after such a prompt, is a correction.
 */
export function conversation(messages: readonly Message[]): Entry[] {
  const { replies, stray } = pairReplies(messages);
  const entries: Entry[] = [];
  const flow: Flow = { prompts: 0, owed: false };
  messages.forEach((message, m) => {
    if (message.role === "system" || message.role === "user") {
      entries.push(promptEntry(message, flow));
    } else if (message.role === "assistant" && Array.isArray(message.content)) {
      const parts = message.content.map(recordOf).map((part, p) => replyPart(part, replies.get(placeOf(m, p)), flow));
      entries.push({ kind: "reply", parts, stopReason: textOf(message.stopReason) });
    } else if (message.role !== "tool" || stray.has(m)) {
      entries.push({ kind: "other", message });
    }
  });
  return entries;
}

/** How many prompts came so far, and whether the next submission corrects one. */
interface Flow {
  prompts: number;
  owed: boolean;
}

function promptEntry(message: Message, flow: Flow): Entry {
  const again = message.role === "user" && flow.prompts++ > 0;
  flow.owed ||= again;
  return { kind: "prompt", role: message.role, text: textOf(message.text), again };
}

function replyPart(part: Record<string, unknown>, reply: ToolReply | undefined, flow: Flow): Part {
  if (part.type !== "toolCall") {
    return { kind: "text", text: textOf(part.text) };
  }
  const id = textOf(part.id);
  const submits = part.name === submitTool;
  const verdict = !submits ? undefined : !reply ? "unanswered" : reply.isError ? "rejected" : "accepted";
  const correction = submits && flow.owed;
  if (submits) {
    flow.owed = verdict === "rejected";
  }
  const malformed = part.malformed === true;
  return {
    kind: "call",
    id,
    name: textOf(part.name),
    arguments: part.arguments,
    malformed,
    reply,
    verdict,
    correction,
  };
}
