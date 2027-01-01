import type { AssistantPart, ConversationMessage, PromptMessage } from "@quasit/api";

import { pairReplies, placeOf } from "./tool-replies.js";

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
  | { readonly kind: "other"; readonly message: ConversationMessage };

/**
 * A recorded conversation in trace order, with each tool reply paired to the call it answers. A reply that matches no
 * call stays an entry of its own. Every user prompt after the first was sent again because the model answered without
 * submitting. A submission after a rejected one, or after such a prompt, is a correction. A saved run keeps no reply to
 * the answer that was accepted, so one without a reply was if the call succeeded: `isAnswered`.
 */
export function conversation(messages: readonly ConversationMessage[], isAnswered = false): Entry[] {
  const { replies, stray } = pairReplies(messages);
  const entries: Entry[] = [];
  const flow: Flow = { prompts: 0, owed: false, unreplied: isAnswered ? "accepted" : "unanswered" };
  messages.forEach((message, m) => {
    if (message.role === "system" || message.role === "user") {
      entries.push(promptEntry(message, flow));
    } else if (message.role === "assistant") {
      const parts = message.content.map((part, p) => replyPart(part, replies.get(placeOf(m, p)), flow));
      entries.push({ kind: "reply", parts, stopReason: message.stopReason });
    } else if (stray.has(m)) {
      entries.push({ kind: "other", message });
    }
  });
  return entries;
}

/** How many prompts came so far, whether the next submission corrects one, and how to read one without a reply. */
interface Flow {
  prompts: number;
  owed: boolean;
  /** What became of a submission without a reply. */
  readonly unreplied: Verdict;
}

function promptEntry(message: PromptMessage, flow: Flow): Entry {
  const again = message.role === "user" && flow.prompts++ > 0;
  flow.owed ||= again;
  return { kind: "prompt", role: message.role, text: message.text, again };
}

function replyPart(part: AssistantPart, reply: ToolReply | undefined, flow: Flow): Part {
  if (part.type === "text") {
    return { kind: "text", text: part.text };
  }
  const submits = part.name === submitTool;
  const verdict = !submits ? undefined : !reply ? flow.unreplied : reply.isError ? "rejected" : "accepted";
  const correction = submits && flow.owed;
  if (submits) {
    flow.owed = verdict === "rejected";
  }
  const malformed = part.malformed === true;
  return {
    kind: "call",
    id: part.id,
    name: part.name,
    arguments: part.arguments,
    malformed,
    reply,
    verdict,
    correction,
  };
}
