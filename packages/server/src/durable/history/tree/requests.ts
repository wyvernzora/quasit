import { chargedTokens, codes, type JsonObject, type RecordedMessage, type TokenUsage } from "@quasit/core";
import { conversationMessage, SUBMIT } from "@quasit/driver-inference";

import type { AnswerBody, AskBody } from "../../frames/model.js";

import type { InvocationFact, RetryFact, TurnFact } from "./facts.js";

/** A fact that later steps add to. */
export type Draft<T> = { -readonly [Key in keyof T]: T[Key] };

const noTokens: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, complete: true };

/** What the steps of one task's requests to models tell. */
export class Requests {
  readonly #path: string;
  readonly #showsConversation: boolean;
  /** All messages of the last request. */
  #messages: readonly JsonObject[] = [];
  #asked: Draft<TurnFact> | Draft<RetryFact> | undefined;
  /** What the last turn shows, and whether it was answered. Nothing before the first turn. */
  #turn: { readonly said: RecordedMessage[]; isAnswered: boolean } | undefined;
  #index = 0;
  /** The calls of tools that the last answer asked for, by their IDs, and those that were made since. */
  #batch: { readonly callIds: readonly string[]; readonly made: Draft<InvocationFact>[] } = { callIds: [], made: [] };

  constructor(path: string, showsConversation: boolean) {
    this.#path = path;
    this.#showsConversation = showsConversation;
  }

  ask({ at, attempt, summary, retry, kept, messages }: AskBody) {
    this.nameCalls();
    this.#messages = [...this.#messages.slice(0, kept), ...messages];
    const place = { path: this.#path, at, attempt };
    const notice = { type: "retry" as const, ...place, reason: retry ?? ("compaction" as const) };
    if (summary) {
      // The history of a conversation has neither what it asks nor its answer.
      this.#asked = notice;
      return [notice];
    }
    const turn = { type: "turn" as const, ...place, index: this.#index, messages: this.#turnOf(at) };
    this.#asked = turn;
    return retry ? [notice, turn] : [turn];
  }

  answer(body: AnswerBody) {
    const { at } = body;
    const usage = usageOf(body);
    if (this.#asked && usage) {
      this.#asked.usage = usage;
    }
    if (body.status !== "succeeded" || this.#asked?.type !== "turn" || !this.#turn) {
      return;
    }
    const { output } = body;
    if (!("response" in output)) {
      this.#turn.said.push({ role: "assistant", content: [], stopReason: "error", at });
      return;
    }
    const message = answerOf(output.response, usage);
    this.#turn.said.push({ ...message, at });
    if (!output.failure) {
      this.#turn.isAnswered = true;
      this.#index += 1;
      this.#batch = { callIds: callIdsIn(message), made: [] };
    }
  }

  /** A call that the task has made since its last request. */
  called(call: Draft<InvocationFact>) {
    this.#batch.made.push(call);
  }

  /**
   * A tool can be refused before it is called, and no step says which. So only all of them together are known. The IDs
   * are of the conversation.
   */
  nameCalls() {
    const { callIds, made } = this.#batch;
    this.#batch = { callIds: [], made: [] };
    if (!this.#showsConversation || made.length !== callIds.length) {
      return;
    }
    for (const [index, callId] of callIds.entries()) {
      const call = made[index];
      if (call) {
        call.callId = callId;
      }
    }
  }

  /** Begin a turn with what the last request says for the first time. What tools replied belongs to the turn before. */
  #turnOf(at: number): TurnFact["messages"] {
    const fresh = this.#freshMessages().map(message => ({ ...conversationMessage(message), at }));
    const said = fresh.filter(({ role }) => role !== "tool");
    this.#turn?.said.push(...fresh.filter(({ role }) => role === "tool"));
    this.#turn = { said, isAnswered: false };
    return this.#showsConversation ? { captured: true, value: said } : { captured: false };
  }

  /** The messages that come after the last answer, unless a turn without an answer showed them already. */
  #freshMessages() {
    if (this.#turn && !this.#turn.isAnswered) {
      return [];
    }
    const answered = this.#messages.findLastIndex(({ role }) => role === "assistant");
    if (answered >= 0 || !this.#turn) {
      return this.#messages.slice(answered + 1);
    }
    // The summary has taken the place of every answer. It comes right after the instructions.
    return this.#messages.slice(this.#messages.findIndex(({ role }) => role !== "system") + 1);
  }
}

/** The answer, which states what the request used as its turn does and not as the provider's library had it. */
function answerOf(response: JsonObject, usage: TokenUsage | undefined) {
  const message = conversationMessage(response);
  if (message.role === "assistant") {
    delete message.usage;
    if (usage) {
      message.usage = usage;
    }
  }
  return message;
}

/** Without the submission of the task's own answer, which is no call. */
const callIdsIn = (message: ReturnType<typeof conversationMessage>) =>
  message.role === "assistant"
    ? message.content.flatMap(part => (part.type === "toolCall" && part.name !== SUBMIT ? [part.id] : []))
    : [];

/** What ends a call or a request because nobody waits for it any more. */
export const isGivenUp = (body: object) =>
  "error" in body && (body.error === codes.timeout || body.error === codes.cancelled);

/**
 * What a request used, or nothing if nobody knows. What was told of one that was sent and did not end as a whole answer
 * is only what it used until then. Of most failures no step says whether the request was sent.
 */
function usageOf(body: AnswerBody): TokenUsage | undefined {
  if (!mayBeSent(body)) {
    return noTokens;
  }
  const { usage } = body;
  // The driver's library has zeros where the provider told nothing.
  if (!usage || (usage.complete && chargedTokens(usage) === 0)) {
    return undefined;
  }
  const isWhole = body.status === "succeeded" && "response" in body.output && !body.output.failure;
  return isWhole ? usage : { ...usage, complete: false };
}

function mayBeSent(body: AnswerBody) {
  if (body.status === "succeeded") {
    return !("unsent" in body.output);
  }
  // Leases are checked only before a request is sent, and a request that is given up after that is marked.
  const isRefused = body.error === codes.lease_lost || (isGivenUp(body) && !body.handedOff);
  return body.requests > 0 && !isRefused;
}
