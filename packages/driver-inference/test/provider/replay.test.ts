import { setImmediate } from "node:timers/promises";

import { expect, test, vi } from "vitest";
import {
  type AssistantMessage,
  type AssistantMessageEvent,
  type AssistantMessageEventStream,
  createAssistantMessageEventStream,
  fauxAssistantMessage,
  fauxText,
  fauxThinking,
  fauxToolCall,
  isContextOverflow,
  isRetryableAssistantError,
  type ToolCall,
} from "@earendil-works/pi-ai";

import { compileSchema } from "@quasit/core";

import { limitsFor } from "../../src/driver/limits.js";
import { collectResponse } from "../../src/provider/collect.js";
import { replayResponse } from "../../src/provider/replay.js";
import type { RecordedResponse } from "../../src/provider/response.js";
import { Budget } from "../../src/turn/budget.js";
import { SUBMIT, submissionError } from "../../src/turn/submission.js";
import { setup } from "../support/fixture.js";
import { collected, eventsOf, generous, nestedArguments, piMessage, start, terminal } from "../support/response.js";

// Pi exports the class as a type only.
const streamPrototype = Object.getPrototypeOf(createAssistantMessageEventStream()) as AssistantMessageEventStream;

/** Read a stream until it closes, without the partial messages, which have grown by then. */
async function read(stream: AssistantMessageEventStream) {
  const events: Record<string, unknown>[] = [];
  for await (const event of stream) {
    const { partial, ...rest } = { partial: undefined, ...event };
    events.push(event.type === "start" ? { ...rest, partial } : rest);
  }
  return events;
}

/** The result, or `pending` if the stream has not settled it by itself. */
function settled(stream: AssistantMessageEventStream) {
  return Promise.race([stream.result(), setImmediate("pending" as const)]);
}

async function settledMessage(stream: AssistantMessageEventStream) {
  const message = await settled(stream);
  expect(message).not.toBe("pending");
  return message as AssistantMessage;
}

/** Ask the faux provider for the given responses in turn, and record each. */
async function recordFaux(...responses: AssistantMessage[]) {
  const { pi, provider } = await setup();
  provider.setResponses(responses);
  const recorded: RecordedResponse[] = [];
  while (provider.getPendingResponseCount()) {
    const stream = pi.streamSimple(provider.getModel(), {
      messages: [{ role: "user", content: "hi", timestamp: 1 }],
    });
    recorded.push(await collectResponse(stream, generous));
  }
  return { api: provider.api, recorded: JSON.parse(JSON.stringify(recorded)) as RecordedResponse[] };
}

test.each(["stop", "length", "toolUse"] as const)("makes a provider's stream again that ended as %s", async reason => {
  const content = [
    fauxThinking("consider"),
    fauxText("first a sentence that takes several chunks"),
    fauxToolCall("lookup", { count: 1 }, { id: "call-z" }),
    fauxToolCall("lookup", { count: 2 }, { id: "call-a" }),
    fauxText("last"),
  ];
  const { api, recorded } = await recordFaux(fauxAssistantMessage(content, { stopReason: reason, timestamp: 1000 }));
  const [response] = recorded as [RecordedResponse];
  const head = { role: "assistant", api, provider: "faux", model: "faux-1", timestamp: 1000, durationMs: 0 };
  const usage = {
    input: 2,
    output: 24,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 26,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  const firstCall = { type: "toolCall", id: "call-z", name: "lookup", arguments: { count: 1 } };
  const secondCall = { type: "toolCall", id: "call-a", name: "lookup", arguments: { count: 2 } };
  const message = {
    ...head,
    usage,
    stopReason: reason,
    content: [
      { type: "thinking", thinking: "consider" },
      { type: "text", text: "first a sentence that takes several chunks" },
      firstCall,
      secondCall,
      { type: "text", text: "last" },
    ],
  };
  const stream = replayResponse(response);
  const events = await read(stream);
  expect(events).toStrictEqual([
    { type: "start", partial: { ...head, usage, stopReason: "pending", content: [] } },
    { type: "thinking_start", contentIndex: 0 },
    { type: "thinking_delta", contentIndex: 0, delta: "consider" },
    { type: "thinking_end", contentIndex: 0, content: "consider" },
    { type: "text_start", contentIndex: 1 },
    { type: "text_delta", contentIndex: 1, delta: "first a sentence that takes several chunks" },
    { type: "text_end", contentIndex: 1, content: "first a sentence that takes several chunks" },
    { type: "toolcall_start", contentIndex: 2 },
    { type: "toolcall_delta", contentIndex: 2, delta: '{"count":1}' },
    { type: "toolcall_end", contentIndex: 2, toolCall: firstCall },
    { type: "toolcall_start", contentIndex: 3 },
    { type: "toolcall_delta", contentIndex: 3, delta: '{"count":2}' },
    { type: "toolcall_end", contentIndex: 3, toolCall: secondCall },
    { type: "text_start", contentIndex: 4 },
    { type: "text_delta", contentIndex: 4, delta: "last" },
    { type: "text_end", contentIndex: 4, content: "last" },
    { type: "done", reason, message },
  ]);
  expect(await settled(stream)).toBe(events.at(-1)?.message);
});

test("starts and ends a response without content", async () => {
  const response = await collected(piMessage({ content: [] }));
  const events = await read(replayResponse(response));
  expect(events.map(event => event.type)).toStrictEqual(["start", "done"]);
});

test("replays the deepest arguments that are recorded from a stack already in use", async () => {
  const deepest = nestedArguments(256);
  const call: ToolCall = { type: "toolCall", id: "call-1", name: "lookup", arguments: deepest };
  const response = await collected(piMessage({ content: [call] }));
  const replayBelow = (frames: number): AssistantMessageEventStream =>
    frames ? replayBelow(frames - 1) : replayResponse(response);
  expect(await settled(replayBelow(500))).toStrictEqual(response);
});

test("grows one partial message as it emits, and shows each block final at its end", async () => {
  const signed: ToolCall = {
    type: "toolCall",
    id: "call-1",
    name: "lookup",
    namespace: "tools",
    thoughtSignature: "signature",
    arguments: { count: 1 },
  };
  const redacted = { type: "thinking", thinking: "[redacted]", thinkingSignature: "sealed", redacted: true } as const;
  const text = { type: "text", text: "hello", textSignature: "signature" } as const;
  const empty = { type: "text", text: "" } as const;
  const thought = { type: "thinking", thinking: "so", thinkingSignature: "signature" } as const;
  const silent = { type: "thinking", thinking: "", thinkingSignature: "signature" } as const;
  const unmarked = { ...signed, argumentsError: "" };
  const content = [redacted, text, signed, empty, thought, silent, unmarked];
  const response = await collected(piMessage({ content }));
  const push = vi.spyOn(streamPrototype, "push");
  const seen: unknown[] = [];
  const partials = new Set<AssistantMessage>();
  push.mockImplementation((event: AssistantMessageEvent) => {
    if ("partial" in event && event.type !== "start") {
      seen.push([event.type, structuredClone(event.partial.content.at(-1))]);
      partials.add(event.partial);
    }
  });
  try {
    replayResponse(response);
  } finally {
    push.mockRestore();
  }
  const { namespace, thoughtSignature, ...unsigned } = signed;
  expect([namespace, thoughtSignature]).toStrictEqual(["tools", "signature"]);
  expect(seen).toStrictEqual([
    ["thinking_start", redacted],
    ["thinking_end", redacted],
    ["text_start", { type: "text", text: "" }],
    ["text_delta", { type: "text", text: "hello" }],
    ["text_end", text],
    ["toolcall_start", { ...unsigned, arguments: {} }],
    ["toolcall_delta", unsigned],
    ["toolcall_end", signed],
    ["text_start", empty],
    ["text_end", empty],
    ["thinking_start", { type: "thinking", thinking: "" }],
    ["thinking_delta", { type: "thinking", thinking: "so" }],
    ["thinking_end", thought],
    ["thinking_start", { type: "thinking", thinking: "" }],
    ["thinking_end", silent],
    ["toolcall_start", { ...unsigned, arguments: {} }],
    ["toolcall_delta", unsigned],
    ["toolcall_end", unmarked],
  ]);
  expect(partials.size).toBe(1);
});

const acceptsEmpty = compileSchema({ type: "object", properties: {}, additionalProperties: false });

/** What the driver answers to the submission in a replayed stream. */
async function submission(call: ToolCall, stopReason: "toolUse" | "length") {
  const response = await collected(piMessage({ content: [call], stopReason }));
  const events = await read(replayResponse(response));
  const calls = events.flatMap(event => (event.type === "toolcall_end" ? [event.toolCall as ToolCall] : []));
  const deltas = events.flatMap(event => (event.type === "toolcall_delta" ? [event.delta] : []));
  const message = await settledMessage(replayResponse(response));
  const budget = new Budget(limitsFor({}), vi.fn(), vi.fn());
  return { calls, deltas, error: submissionError(calls, message.stopReason, acceptsEmpty, budget) };
}

test("a submission of {} passes, and malformed arguments shown as {} do not", async () => {
  const valid: ToolCall = { type: "toolCall", id: "call-1", name: SUBMIT, arguments: {} };
  const malformed = { ...valid, argumentsError: "Unexpected end\n\nReceived arguments:\n{" };
  const refused = expect.stringMatching(/^Malformed arguments /) as string;
  expect(await submission(valid, "toolUse")).toStrictEqual({ calls: [valid], deltas: ["{}"], error: undefined });
  expect(await submission(malformed, "toolUse")).toStrictEqual({ calls: [malformed], deltas: [], error: refused });
  expect(await submission(valid, "length")).toStrictEqual({ calls: [valid], deltas: ["{}"], error: refused });
});

test("a consumer that changes its message changes neither the record nor another replay", async () => {
  const call: ToolCall = { type: "toolCall", id: "call-1", name: "lookup", arguments: { nested: { count: 1 } } };
  const response = await collected(piMessage({ content: [call] }));
  const before = structuredClone(response);
  const first = await settledMessage(replayResponse(response));
  const [changed] = first.content as [ToolCall];
  Reflect.set(changed.arguments.nested as object, "count", 2);
  first.usage.cost.total = 99;
  first.content.push({ type: "text", text: "added" });
  expect(response).toStrictEqual(before);
  expect(await settled(replayResponse(response))).toStrictEqual(before);
});

test("replays a failed request as one error whose message is the result", async () => {
  const response = await collected(piMessage({ content: [], stopReason: "error", errorMessage: "sentinel" }));
  const stream = replayResponse(response, "401 fake");
  const message = { ...piMessage({ content: [], stopReason: "error", errorMessage: "401 fake" }), durationMs: 0 };
  expect(await settled(stream)).toStrictEqual(message);
  expect(await read(stream)).toStrictEqual([{ type: "error", reason: "error", error: message }]);
  expect(await settled(replayResponse(response, ""))).toHaveProperty("errorMessage", "");
});

test("replays an abort in the middle of a call without an event of the call", async () => {
  const call: ToolCall = { type: "toolCall", id: "call-1", name: "lookup", arguments: { count: 1 } };
  const aborted = piMessage({ content: [{ type: "text", text: "partial" }, call], stopReason: "aborted" });
  const source = eventsOf(
    start(),
    { type: "toolcall_start", contentIndex: 1, partial: aborted },
    { type: "toolcall_delta", contentIndex: 1, delta: '{"count":1', partial: aborted },
    terminal(aborted),
  );
  const stream = replayResponse(await collectResponse(source, generous), "Request was aborted");
  const message = { ...aborted, durationMs: 0, errorMessage: "Request was aborted" };
  const result = await settled(stream);
  expect(result).toStrictEqual(message);
  const events = await read(stream);
  expect(events).toStrictEqual([{ type: "error", reason: "aborted", error: message }]);
  expect(events[0]?.error).toBe(result);
});

test("gives a failed summary and the one after it by their results alone, each with its own usage", async () => {
  const failed = fauxAssistantMessage("stream broke", { stopReason: "error", errorMessage: "503 Service Unavailable" });
  const { recorded } = await recordFaux(failed, fauxAssistantMessage("summary"));
  const [first, second] = recorded as [RecordedResponse, RecordedResponse];
  const messages = [replayResponse(first, "503 Service Unavailable"), replayResponse(second)];
  const [error, summary] = (await Promise.all(messages.map(settledMessage))) as [AssistantMessage, AssistantMessage];
  expect(error).toMatchObject({
    stopReason: "error",
    content: [{ type: "text", text: "stream broke" }],
    usage: { input: 2, output: 3, totalTokens: 5 },
  });
  expect(summary).toMatchObject({
    stopReason: "stop",
    content: [{ type: "text", text: "summary" }],
    usage: { input: 2, output: 2, totalTokens: 4 },
  });
});

test("Pi retries or compacts only by the error text it is given", async () => {
  const response = await collected(piMessage({ stopReason: "error", errorMessage: "503 Service Unavailable" }));
  const silent = await settledMessage(replayResponse(response));
  const transient = await settledMessage(replayResponse(response, "503 Service Unavailable"));
  const overflow = await settledMessage(replayResponse(response, "context_length_exceeded"));
  expect(silent).not.toHaveProperty("errorMessage");
  expect([silent, transient, overflow].map(message => isRetryableAssistantError(message))).toStrictEqual([
    false,
    true,
    false,
  ]);
  expect([silent, transient, overflow].map(message => isContextOverflow(message, 128000))).toStrictEqual([
    false,
    false,
    true,
  ]);
});

test("gives a successful response no error text", async () => {
  const response = await collected(piMessage());
  expect(await settled(replayResponse(response, "503 Service Unavailable"))).toStrictEqual(response);
});

test.each([
  [undefined, 0],
  [321, 321],
])("a recorded duration of %s stays %i in every replay", async (durationMs, expected) => {
  // Pi times a message that is no older than its stream.
  const timestamp = Date.now() + 86_400_000;
  const response = await collected({ ...piMessage({ timestamp }), ...(durationMs !== undefined && { durationMs }) });
  const before = structuredClone(response);
  const now = vi.spyOn(performance, "now");
  let elapsed = 0;
  now.mockImplementation(() => (elapsed += 1000));
  try {
    const first = await settledMessage(replayResponse(response));
    const second = await settledMessage(replayResponse(response));
    expect(first).toStrictEqual({ ...piMessage({ timestamp }), durationMs: expected });
    expect(second).toStrictEqual(first);
    expect(await collectResponse(replayResponse(response), generous)).toStrictEqual(before);
    expect(response).toStrictEqual(before);
  } finally {
    now.mockRestore();
  }
});
