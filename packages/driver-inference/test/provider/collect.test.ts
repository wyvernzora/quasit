import { expect, test } from "vitest";
import type { AssistantMessage, AssistantMessageEvent, ToolCall } from "@earendil-works/pi-ai";

import { collectResponse } from "../../src/provider/collect.js";
import { ResponseError } from "../../src/provider/response.js";
import { eventsOf, generous, piMessage, pulled, start, terminal } from "../support/response.js";

const partial = piMessage({ stopReason: "pending", content: [] });
const messages = {
  order: "Model stream sent an event out of order",
  incomplete: "Model stream ended without a terminal event",
  unsupported: "Model stream ended with a response that is not finished",
  limit: "Model response exceeded its size bounds",
  invalid: "Model response is not valid",
  source: "Model stream failed",
};

function textDelta(delta: string): AssistantMessageEvent {
  return { type: "text_delta", contentIndex: 0, delta, partial };
}

/** The failure of a collection, checked to hold nothing but its fixed text. */
async function failure(events: AsyncIterable<AssistantMessageEvent>) {
  const error: unknown = await collectResponse(events, generous).catch((thrown: unknown) => thrown);
  if (!(error instanceof ResponseError)) {
    return error;
  }
  expect(error.message).toBe(messages[error.reason]);
  expect(Object.keys(error)).toStrictEqual(["reason"]);
  expect(error).not.toHaveProperty("cause");
  return error.reason;
}

/** A provider that reuses one message for its partials, its last event and what it does afterwards. */
async function* interleaved(message: AssistantMessage) {
  const first: ToolCall = { type: "toolCall", id: "call-a", name: "lookup", arguments: {} };
  const second: ToolCall = { type: "toolCall", id: "call-b", name: "lookup", arguments: {} };
  const whole: ToolCall = { type: "toolCall", id: "call-c", name: "lookup", arguments: { whole: true } };
  yield await Promise.resolve<AssistantMessageEvent>({ type: "start", partial: message });
  message.content.push(first, second, whole);
  yield { type: "toolcall_start", contentIndex: 0, partial: message } as const;
  yield { type: "toolcall_start", contentIndex: 1, partial: message } as const;
  yield { type: "toolcall_delta", contentIndex: 0, delta: '{"text":"\\u00', partial: message } as const;
  yield { type: "toolcall_delta", contentIndex: 1, delta: '{"draft":"\ud83d', partial: message } as const;
  first.arguments = { text: "partial" };
  yield { type: "toolcall_delta", contentIndex: 0, delta: 'e9"}', partial: message } as const;
  yield { type: "toolcall_delta", contentIndex: 1, delta: '\ude00"}', partial: message } as const;
  first.arguments = { text: "é" };
  second.arguments = { final: { face: "😀" } };
  yield { type: "toolcall_end", contentIndex: 1, toolCall: second, partial: message } as const;
  yield { type: "toolcall_end", contentIndex: 0, toolCall: first, partial: message } as const;
  message.stopReason = "toolUse";
  yield { type: "done", reason: "toolUse", message } as const;
  Reflect.set(second.arguments.final as object, "face", "changed");
  message.usage.cost.total = 99;
  message.content.length = 0;
}

test("keeps the final message as it was when it arrived, whatever its pieces said", async () => {
  const source = interleaved(piMessage({ content: [], stopReason: "pending" }));
  await expect(collectResponse(source, generous)).resolves.toStrictEqual({
    ...piMessage({ stopReason: "toolUse" }),
    durationMs: 0,
    content: [
      { type: "toolCall", id: "call-a", name: "lookup", arguments: { text: "é" } },
      { type: "toolCall", id: "call-b", name: "lookup", arguments: { final: { face: "😀" } } },
      { type: "toolCall", id: "call-c", name: "lookup", arguments: { whole: true } },
    ],
  });
});

test.each(["error", "aborted"] as const)("keeps a response that ends as %s before it starts", async stopReason => {
  const source = eventsOf(terminal(piMessage({ stopReason, content: [] })));
  await expect(collectResponse(source, generous)).resolves.toMatchObject({
    stopReason,
    content: [],
    usage: { input: 7, output: 5 },
  });
});

const done = terminal(piMessage());
test.each<[string, string, AssistantMessageEvent[]]>([
  ["an update before the start", "order", [textDelta("x"), start(), done]],
  ["an end before the start", "order", [done]],
  ["a second start", "order", [start(), start(), done]],
  ["a second end", "order", [start(), done, terminal(piMessage({ stopReason: "error" }))]],
  ["an update after the end", "order", [start(), done, textDelta("x")]],
  ["no end", "incomplete", [start(), textDelta("sentinel")]],
  ["no event", "incomplete", []],
  ["a deferred response", "unsupported", [start(), terminal(piMessage({ stopReason: "deferred" }))]],
  [
    "a pending response",
    "unsupported",
    [start(), { type: "done", reason: "stop", message: piMessage({ stopReason: "pending" }) }],
  ],
  [
    "a reason its message does not have",
    "invalid",
    [start(), { type: "done", reason: "stop", message: piMessage({ stopReason: "length" }) }],
  ],
  [
    "a success that holds a failed message",
    "invalid",
    [start(), { type: "done", reason: "error", message: piMessage({ stopReason: "error" }) } as never],
  ],
  [
    "a failure that holds a finished message",
    "invalid",
    [start(), { type: "error", reason: "stop", error: piMessage() } as never],
  ],
  ["an end without a message", "invalid", [start(), { type: "done", reason: "stop" } as never]],
  ["an event that is not an object", "invalid", [start(), null as never, done]],
  ["a delta that is not text", "invalid", [start(), textDelta(1 as never), done]],
  ["a delta that is missing", "invalid", [start(), textDelta(undefined as never), done]],
  ["an event of another type", "invalid", [start(), { type: "image_start", contentIndex: 0, partial } as never, done]],
])("refuses a stream with %s", async (_name, reason, events) => {
  expect(await failure(eventsOf(...events))).toBe(reason);
});

const thrown = "sentinel: Bearer fake-token";
test.each([
  ["before its end", [start(), textDelta("partial")], new Error(thrown)],
  ["after its end", [start(), done], new Error(thrown)],
  ["a failure of this kind", [start()], Object.assign(new ResponseError("limit"), { headers: thrown, cause: thrown })],
])("a stream that throws %s gives no response and nothing of the error", async (_name, events, error) => {
  async function* broken() {
    yield* eventsOf(...events);
    throw error;
  }
  expect(await failure(broken())).toBe("source");
});

test("a source that throws as it is closed does not hide why it was refused", async () => {
  async function* broken() {
    try {
      yield* eventsOf(start(), start());
    } finally {
      await Promise.reject(new Error(thrown));
    }
  }
  expect(await failure(broken())).toBe("order");
});

// Four, two and three bytes of UTF-8, in two, one and one UTF-16 units.
const deltas: AssistantMessageEvent[] = [
  textDelta("😀"),
  { type: "thinking_delta", contentIndex: 1, delta: "é", partial },
  { type: "toolcall_delta", contentIndex: 2, delta: "→", partial },
];

test("counts the bytes of text, thinking and argument deltas, and accepts exactly the bound", async () => {
  const source = pulled([start(), ...deltas, done]);
  await expect(collectResponse(source.events, { ...generous, maxDeltaBytes: 9 })).resolves.toMatchObject({
    stopReason: "stop",
  });
});

test.each([
  [3, 2],
  [5, 3],
  [8, 4],
])("stops at the delta that passes %i bytes and closes the source", async (maxDeltaBytes, pulls) => {
  const source = pulled([start(), ...deltas, done]);
  const result = collectResponse(source.events, { ...generous, maxDeltaBytes });
  await expect(result).rejects.toMatchObject({ reason: "limit", message: messages.limit });
  expect(source.next).toHaveBeenCalledTimes(pulls);
  expect(source.close).toHaveBeenCalledOnce();
});

test("bounds the bytes of the whole response, which can pass them without a delta", async () => {
  const signed = piMessage({ content: [{ type: "text", text: "", textSignature: "é".repeat(500) }] });
  const exact = 1000 + Buffer.byteLength(JSON.stringify({ ...signed, content: [], durationMs: 0 }));
  const maxResponseBytes = exact + '{"type":"text","text":"","textSignature":""}'.length;
  await expect(
    collectResponse(eventsOf(start(), terminal(signed)), { ...generous, maxResponseBytes }),
  ).resolves.toMatchObject({ content: signed.content });
  const source = pulled([start(), terminal(signed)]);
  const result = collectResponse(source.events, { ...generous, maxResponseBytes: maxResponseBytes - 1 });
  await expect(result).rejects.toMatchObject({ reason: "limit" });
  expect(source.next).toHaveBeenCalledTimes(2);
  expect(source.close).toHaveBeenCalledOnce();
});

test.each([0, -1, 1.5, 2 ** 53, NaN, Infinity])("refuses a bound of %d without reading the source", async bound => {
  const source = pulled([start(), done]);
  for (const bounds of [
    { ...generous, maxDeltaBytes: bound },
    { ...generous, maxResponseBytes: bound },
  ]) {
    await expect(collectResponse(source.events, bounds)).rejects.toThrow(
      new RangeError("Response bounds must be positive safe integers"),
    );
  }
  expect(source.next).not.toHaveBeenCalled();
});
