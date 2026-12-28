import type { Message } from "../trace/call-tree.js";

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

const text = (value: unknown) => (typeof value === "string" ? value : "");
const place = (m: number, p: number) => String(m) + ":" + String(p);
const record = (value: unknown) =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/**
 * The replies of a conversation by the place of the call each answers, `<message>:<part>`: the nearest earlier call
 * with the reply's `callId` that has no reply yet, since a model can use one ID again. The tool messages that answer
 * no call are listed by their index.
 */
function pair(messages: readonly Message[]) {
  const replies = new Map<string, ToolReply>();
  const stray = new Set<number>();
  const waiting = new Map<string, string[]>();
  messages.forEach((message, m) => {
    if (message.role === "assistant" && Array.isArray(message.content))
      message.content.map(record).forEach((part, p) => {
        if (part.type === "toolCall") waiting.set(text(part.id), [...(waiting.get(text(part.id)) ?? []), place(m, p)]);
      });
    if (message.role !== "tool") return;
    const at = waiting.get(text(message.callId))?.pop();
    if (at === undefined) stray.add(m);
    else replies.set(at, { text: text(message.text), isError: !!message.isError });
  });
  return { replies, stray };
}

/**
 * A recorded conversation in trace order, with each tool reply paired to the call it answers. A reply that matches no
 * call stays an entry of its own. Every user prompt after the first was sent again because the model answered without
 * submitting. A submission after a rejected one, or after such a prompt, is a correction.
 */
export function conversation(messages: readonly Message[]): Entry[] {
  const { replies, stray } = pair(messages);
  const entries: Entry[] = [];
  let prompts = 0;
  let owed = false;
  messages.forEach((message, m) => {
    if (message.role === "system" || message.role === "user") {
      const again = message.role === "user" && prompts++ > 0;
      owed ||= again;
      entries.push({ kind: "prompt", role: message.role, text: text(message.text), again });
    } else if (message.role === "assistant" && Array.isArray(message.content)) {
      const parts = message.content.map(record).map((part, p): Part => {
        if (part.type !== "toolCall") return { kind: "text", text: text(part.text) };
        const id = text(part.id);
        const reply = replies.get(place(m, p));
        const submits = part.name === submitTool;
        const verdict = !submits ? undefined : !reply ? "unanswered" : reply.isError ? "rejected" : "accepted";
        const correction = submits && owed;
        if (submits) owed = verdict === "rejected";
        const malformed = part.malformed === true;
        return {
          kind: "call",
          id,
          name: text(part.name),
          arguments: part.arguments,
          malformed,
          reply,
          verdict,
          correction,
        };
      });
      entries.push({ kind: "reply", parts, stopReason: text(message.stopReason) });
    } else if (message.role !== "tool" || stray.has(m)) entries.push({ kind: "other", message });
  });
  return entries;
}
