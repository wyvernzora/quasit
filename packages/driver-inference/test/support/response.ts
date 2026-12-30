import { vi } from "vitest";
import type { AssistantMessage, AssistantMessageEvent, JsonObject } from "@earendil-works/pi-ai";

import { collectResponse } from "../../src/provider/collect.js";
import type { RecordedResponse } from "../../src/provider/response.js";

export const generous = { maxDeltaBytes: 100_000, maxResponseBytes: 100_000 };

/** A new message each time, so that a test can change it. */
export function piMessage(overrides: Partial<AssistantMessage> = {}): AssistantMessage {
  return {
    role: "assistant",
    api: "faux-api",
    provider: "faux",
    model: "faux-1",
    content: [{ type: "text", text: "hello" }],
    usage: {
      input: 7,
      output: 5,
      cacheRead: 3,
      cacheWrite: 2,
      totalTokens: 17,
      cost: { input: 0.7, output: 0.5, cacheRead: 0.3, cacheWrite: 0.2, total: 1.7 },
    },
    stopReason: "stop",
    timestamp: 1000,
    ...overrides,
  };
}

export function start(): AssistantMessageEvent {
  return { type: "start", partial: piMessage({ stopReason: "pending", content: [] }) };
}

/** The last event of a message, by its own stop reason. */
export function terminal(message: AssistantMessage): AssistantMessageEvent {
  const reason = message.stopReason;
  if (reason === "error" || reason === "aborted") {
    return { type: "error", reason, error: message };
  }
  if (reason === "pending") {
    throw new Error("A pending message ends no stream");
  }
  return { type: "done", reason, message };
}

export async function* eventsOf(...events: AssistantMessageEvent[]) {
  for (const event of events) {
    yield await Promise.resolve(event);
  }
}

/** Pulled by hand, to see what is read after a bound is passed and whether the source is closed. */
export function pulled(events: AssistantMessageEvent[]) {
  const iterator = eventsOf(...events);
  const next = vi.fn(() => iterator.next());
  const close = vi.fn(() => iterator.return());
  return { next, close, events: { [Symbol.asyncIterator]: () => ({ next, return: close }) } };
}

/** Arguments as Pi parses them, with the object itself as the first level. */
export function nestedArguments(levels: number) {
  return JSON.parse('{"x":' + "[".repeat(levels - 1) + "]".repeat(levels - 1) + "}") as JsonObject;
}

/** Collect a message that arrives whole, and pass it through the text it would be stored as. */
export async function collected(message: AssistantMessage) {
  const response = await collectResponse(eventsOf(start(), terminal(message)), generous);
  return JSON.parse(JSON.stringify(response)) as RecordedResponse;
}
