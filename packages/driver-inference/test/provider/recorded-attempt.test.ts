import { once } from "node:events";
import { setImmediate } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";
import {
  type AssistantMessage,
  type AssistantMessageEvent,
  type Context,
  isContextOverflow,
  isRetryableAssistantError,
  normalizeContext,
} from "@earendil-works/pi-ai";

import { codes, type JsonObject, QuasitError } from "@quasit/core";

import { limitsFor } from "../../src/driver/limits.js";
import type { ModelRecorder, ModelTransport, TransportEnd } from "../../src/driver/recorder.js";
import type { Observation, Stream } from "../../src/provider/observation.js";
import { sendObserved } from "../../src/provider/send.js";
import { Budget } from "../../src/turn/budget.js";
import { AnswerStore, mismatch } from "../support/recording.js";
import { collected, eventsOf, piMessage, start, terminal } from "../support/response.js";

const model = { id: "faux-1", provider: "faux", api: "faux-api" } as Parameters<Stream>[0];
const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 1 }] });
const partial = piMessage({ stopReason: "pending", content: [] });
const delta: AssistantMessageEvent = { type: "text_delta", contentIndex: 0, delta: "x".repeat(50), partial };

/** The session's side of one turn, over a provider that asks for the reservation before it answers, as Pi does. */
function turnOver(recorder: ModelRecorder, events: () => AsyncIterable<AssistantMessageEvent>) {
  const signal = new AbortController().signal;
  const reserveModelRequest = vi.fn();
  const emit = vi.fn();
  const providerAuthFailure = vi.fn();
  const signals: (AbortSignal | undefined)[] = [];
  async function* answer(options: Parameters<Stream>[2]) {
    signals.push(options?.signal);
    try {
      await options?.transformHeaders?.({});
    } catch (error) {
      yield terminal(piMessage({ content: [], stopReason: "error", errorMessage: String(error) }));
      return;
    }
    yield* events();
  }
  const observation: Observation = {
    turn: {
      prompt: "hi",
      signal,
      invocation: { signal, reserveModelRequest, emit } as never,
      checkDeadline: vi.fn(),
      providerAuthFailure,
      update: vi.fn(),
      call: vi.fn(),
    },
    budget: new Budget(limitsFor({}), vi.fn(), vi.fn()),
    reportUsage: vi.fn(),
    stream: (_model, _context, options) => answer(options) as never,
    compacting: false,
    failure: undefined,
    recording: { recorder, nextAttempt: 0 },
  };
  const send = (options?: Parameters<Stream>[2], asked: Context = context) =>
    sendObserved(observation, model, asked, options);
  return { observation, send, signals, emit, reserveModelRequest, providerAuthFailure };
}

const broken = new Error("terminated");

async function* breaking() {
  yield* eventsOf(start(), delta);
  throw broken;
}

const failed = { stopReason: "error", errorMessage: "Model answer was not recorded", content: [] };

test.each([
  ["ends without an answer", { reason: "incomplete" }, () => eventsOf(start(), delta)],
  [
    "ends as aborted",
    { reason: "incomplete" },
    () => eventsOf(start(), delta, terminal(piMessage({ stopReason: "aborted" }))),
  ],
  ["passes its bounds", { reason: "limit" }, () => eventsOf(start(), delta, delta, terminal(piMessage()))],
  ["breaks", broken, breaking],
])("a stream that %s is fatal, saves nothing and allows no other request", async (_name, cause, events) => {
  const store = new AnswerStore();
  const recorder = { ...store.recorder(), bounds: { maxDeltaBytes: 80, maxResponseBytes: 10_000 } };
  const { observation, send, signals, emit } = turnOver(recorder, events);
  const message = await send().result();
  expect(message).toMatchObject(failed);
  expect([isRetryableAssistantError(message), isContextOverflow(message)]).toStrictEqual([false, false]);
  if (cause === broken) {
    expect(observation.budget.failure).toBe(broken);
  } else {
    expect(observation.budget.failure).toMatchObject(cause);
  }
  expect(store.saved.size).toBe(0);
  expect(emit).toHaveBeenCalledOnce();
  expect(signals[0]?.aborted).toBe(true);
  expect(() => send()).toThrow("Model answer was not recorded");
  expect(signals).toHaveLength(1);
});

const none = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };
const untold = { ...none, cost: { ...none, total: 0 } };
const spent = new QuasitError(codes.limit, "Exceeded maxTokens");

test.each<[string, Partial<AssistantMessage>, Error | undefined, number[]]>([
  ["an answer", {}, undefined, [17]],
  ["an answer without a total", { usage: { ...untold, input: 7, output: 5 } }, undefined, [12]],
  ["an answer that is over the limit of the run", {}, spent, [17]],
  ["an answer whose provider told no usage", { usage: untold }, undefined, []],
  ["an error, which can come before all was counted", { content: [], stopReason: "error" }, undefined, []],
])("the host hears the tokens of a request once if they are known: %s", async (_name, message, refused, tokens) => {
  const store = new AnswerStore();
  const { observation, send, emit } = turnOver(store.recorder(), () => eventsOf(start(), terminal(piMessage(message))));
  emit.mockImplementation(() => {
    if (refused) {
      throw refused;
    }
  });
  await send().result();
  expect(store.tokens).toStrictEqual(tokens.map(told => [0, told]));
  expect(emit).toHaveBeenCalledOnce();
  expect(observation.budget.failure).toBe(refused);
  expect(store.saved.size).toBe(refused ? 0 : 1);
});

test("a host that fails to note the tokens still gets the usage of the request, and the task ends", async () => {
  const recorder = new AnswerStore().recorder();
  recorder.record = (_request, send) =>
    send({
      onTokens: () => {
        throw lost;
      },
    });
  const { observation, send, emit } = turnOver(recorder, () => eventsOf(start(), terminal(piMessage())));
  await expect(send().result()).resolves.toMatchObject(failed);
  expect(observation.budget.failure).toBe(lost);
  expect(emit.mock.calls).toMatchObject([[{ type: "usage", usage: { totalTokens: 17, complete: true } }]]);
});

test("a refused reservation is no answer of the provider", async () => {
  const store = new AnswerStore();
  const { observation, send, emit, reserveModelRequest } = turnOver(store.recorder(), () => eventsOf());
  const denied = new QuasitError(codes.limit, "budget exhausted");
  reserveModelRequest.mockImplementation(() => {
    throw denied;
  });
  await expect(send().result()).resolves.toMatchObject(failed);
  expect(observation.budget.failure).toBe(denied);
  expect(store.saved.size).toBe(0);
  expect(emit).not.toHaveBeenCalled();
});

test("a recorder that asks for a second request gets none", async () => {
  const recorder = new AnswerStore().recorder();
  recorder.record = async (_request, send) => {
    const answer = await send();
    await send().catch(() => undefined);
    return answer;
  };
  const { observation, send, signals } = turnOver(recorder, () => eventsOf(start(), terminal(piMessage())));
  await expect(send().result()).resolves.toMatchObject(failed);
  expect(observation.budget.failure).toMatchObject({ message: "A model request can be sent only once" });
  expect(signals).toHaveLength(1);
});

test.each([
  ["401 private", "auth", { retry: false, compact: false }],
  ["503 private", "other", { retry: true, compact: false }],
  ["private: context_length_exceeded", "other", { retry: false, compact: true }],
  ["private", "other", { retry: false, compact: false }],
])("replays the provider's error %j with its classification alone", async (errorMessage, category, after) => {
  const store = new AnswerStore();
  const error = terminal(piMessage({ content: [], stopReason: "error", errorMessage }));
  const first = turnOver(store.recorder(), () => eventsOf(error));
  const message = await first.send().result();
  expect(store.saved.get(0)).not.toContain("private");
  expect({ retry: isRetryableAssistantError(message), compact: isContextOverflow(message) }).toStrictEqual(after);

  const second = turnOver(store.recorder(), () => eventsOf());
  expect(await second.send().result()).toStrictEqual({ ...message, timestamp: expect.any(Number) as number });
  for (const { observation } of [first, second]) {
    expect(observation.failure).toBe(category);
    expect(observation.budget.failure).toBeUndefined();
  }
  expect(first.providerAuthFailure).toHaveBeenCalledTimes(category === "auth" ? 1 : 0);
  expect(second.providerAuthFailure).not.toHaveBeenCalled();
  expect(second.signals).toHaveLength(0);
});

test("a summary that can be tried again is, also when it was too large", async () => {
  const errorMessage = "500 server error: context_length_exceeded";
  const error = terminal(piMessage({ content: [], stopReason: "error", errorMessage }));
  const { observation, send } = turnOver(new AnswerStore().recorder(), () => eventsOf(error));
  expect(isContextOverflow(await send().result())).toBe(true);
  observation.compacting = true;
  const summary = await send().result();
  expect([isRetryableAssistantError(summary), isContextOverflow(summary)]).toStrictEqual([true, false]);
});

/** The transport of a host whose request ended so, by which these tests send nothing. */
const endedAs = (end: TransportEnd): ModelTransport => ({ fetch: vi.fn(), end: () => end });
const cutOff = terminal(piMessage({ stopReason: "error", errorMessage: "private" }));
const whole = terminal(piMessage());

test.each<[string, TransportEnd, () => AsyncIterable<AssistantMessageEvent>, object]>([
  ["was not sent", "unsent", () => eventsOf(cutOff), { unsent: "connection" }],
  ["lost its answer", "lost", () => eventsOf(start(), delta, cutOff), { lost: true }],
  ["lost its answer, on which the stream breaks", "lost", breaking, { lost: true }],
  ["lost its answer, on which the stream ends", "lost", () => eventsOf(start(), delta), { lost: true }],
  [
    "lost what came after its whole answer",
    "lost",
    () => eventsOf(start(), whole),
    { response: { stopReason: "stop" } },
  ],
  ["was refused by the provider", "answered", () => eventsOf(cutOff), { failure: { category: "other" } }],
])("a request that %s is recorded as that, and asked again only if it had no answer", async (_, end, events, saved) => {
  const store = new AnswerStore();
  const { observation, send, emit } = turnOver(store.recorder(undefined, endedAs(end)), events);
  const message = await send().result();
  const { answer } = JSON.parse(store.saved.get(0) ?? "") as { answer: object };
  expect(answer).toMatchObject(saved);
  expect(isRetryableAssistantError(message)).toBe("unsent" in saved || "lost" in saved);
  expect(observation.budget.failure).toBeUndefined();
  if (!("response" in answer)) {
    expect(answer).toStrictEqual(saved);
    expect(message.content).toStrictEqual([]);
  }
  // What was counted until the answer broke off is not all of it.
  expect(emit.mock.calls).toMatchObject([[{ type: "usage", usage: { complete: !("lost" in saved) } }]]);
});

const refusal = new QuasitError(codes.limit, "The grant is spent");

test.each<[string, TransportEnd, object]>([
  ["the host refused", { refusal }, refusal],
  ["the provider's library never sent", "unasked", { code: codes.provider, message: "Model request was not sent" }],
])("a request that %s has no answer and ends the task", async (_, end, failure) => {
  const store = new AnswerStore();
  const { observation, send } = turnOver(store.recorder(undefined, endedAs(end)), () => eventsOf(cutOff));
  await expect(send().result()).resolves.toMatchObject(failed);
  expect(observation.budget.failure).toMatchObject(failure);
  expect(store.saved.size).toBe(0);
});

const cancelled = new QuasitError(codes.cancelled, "Prompt cancelled");
type Harness = ReturnType<typeof turnOver>;
const stops: [string, (harness: Harness, controller: AbortController) => void][] = [
  [
    "deadline",
    ({ observation }) => {
      observation.turn.checkDeadline = () => {
        throw cancelled;
      };
    },
  ],
  [
    "cancellation",
    (_harness, controller) => {
      controller.abort(cancelled);
    },
  ],
  [
    "budget",
    ({ observation }) => {
      observation.budget.fail(cancelled);
    },
  ],
];

test.each(stops)("a whole answer that ends after the %s is neither saved nor given to Pi", async (_name, stop) => {
  const store = new AnswerStore();
  const controller = new AbortController();
  const harness = turnOver(store.recorder(), async function* () {
    yield await Promise.resolve(start());
    stop(harness, controller);
    yield terminal(piMessage());
  });
  const message = await harness.send({ signal: controller.signal }).result();
  expect(message).toMatchObject({ content: [], errorMessage: failed.errorMessage });
  expect(harness.observation.budget.failure).toBe(cancelled);
  expect(store.tokens).toStrictEqual([[0, 17]]);
  expect(store.saved.size).toBe(0);
});

/** Do something once the recorder has answered and before Pi has the answer, which waits for the clock. */
async function beforeDelivery(result: Promise<AssistantMessage>, answered: Promise<unknown>, act: () => void) {
  await answered;
  await setImmediate();
  act();
  vi.setSystemTime(Date.now() + 1);
  return result;
}

test("after its answer a recorder can change it no more, and a cancelled turn does not get it", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const recorder = new AnswerStore().recorder();
  let answered = Promise.withResolvers<JsonObject>();
  recorder.record = async (_request, send) => {
    const answer = await send();
    answered.resolve(answer);
    return answer;
  };
  const { observation, send } = turnOver(recorder, () => eventsOf(start(), terminal(piMessage())));
  const changed = beforeDelivery(send().result(), answered.promise, () => {
    void answered.promise.then(answer => Object.assign(answer, { content: [] }));
  });
  await expect(changed).resolves.toMatchObject({ content: piMessage().content });

  answered = Promise.withResolvers();
  const controller = new AbortController();
  const stopped = beforeDelivery(send({ signal: controller.signal }).result(), answered.promise, () => {
    controller.abort(cancelled);
  });
  await expect(stopped).resolves.toMatchObject({ content: [] });
  expect(observation.budget.failure).toBe(cancelled);
});

test.each<[string, TransportEnd, () => AsyncIterable<AssistantMessageEvent>]>([
  ["has an error", "answered", () => eventsOf(start(), cutOff)],
  ["breaks and loses its answer", "lost", breaking],
])("a cancelled request whose stream then %s keeps the reason and is not recorded", async (_, end, events) => {
  const controller = new AbortController();
  const store = new AnswerStore();
  const { observation, send, emit } = turnOver(store.recorder(undefined, endedAs(end)), async function* () {
    controller.abort(cancelled);
    yield* events();
  });
  await expect(send({ signal: controller.signal }).result()).resolves.toMatchObject({ stopReason: "aborted" });
  expect(observation.budget.failure).toBe(cancelled);
  expect(store.saved.size).toBe(0);
  expect(emit).toHaveBeenCalledOnce();
});

test("a turn cancelled while the recorder looks for the answer opens no stream", async () => {
  const controller = new AbortController();
  const recorder = new AnswerStore().recorder();
  recorder.record = (_request, send) => {
    controller.abort(cancelled);
    return send();
  };
  const { observation, send, signals } = turnOver(recorder, () => eventsOf(start(), terminal(piMessage())));
  await send({ signal: controller.signal }).result();
  expect(observation.budget.failure).toBe(cancelled);
  expect(signals).toHaveLength(0);
});

const lost = new Error("the store is gone");

test.each([
  ["failed", () => Promise.reject(lost)],
  ["answered", () => collected(piMessage()) as Promise<unknown> as Promise<JsonObject>],
])("a recorder that has %s can no longer send", async (_name, settle) => {
  let retained: (() => Promise<unknown>) | undefined;
  const recorder = new AnswerStore().recorder();
  recorder.record = (_request, send) => {
    retained = send;
    return settle();
  };
  const { send, signals, reserveModelRequest } = turnOver(recorder, () => eventsOf(start(), terminal(piMessage())));
  await send().result();
  await expect(retained?.()).rejects.toThrow("only while it is being recorded");
  expect(signals).toHaveLength(0);
  expect(reserveModelRequest).not.toHaveBeenCalled();
});

test("a recorder that fails while the request runs ends it, and its usage is still the provider's", async () => {
  const controller = new AbortController();
  const recorder = new AnswerStore().recorder();
  recorder.record = (_request, send) => {
    void send().catch(() => undefined);
    return new Promise((_resolve, reject) => {
      controller.signal.addEventListener("abort", () => {
        reject(lost);
      });
    });
  };
  const { observation, send, signals, emit } = turnOver(recorder, async function* () {
    yield await Promise.resolve(start());
    controller.abort(cancelled);
    await setImmediate();
    yield terminal(piMessage({ content: [], stopReason: "aborted" }));
  });
  await send({ signal: controller.signal }).result();
  expect(observation.budget.failure).toBe(lost);
  expect(signals[0]?.aborted).toBe(true);
  expect(emit.mock.calls).toMatchObject([[{ type: "usage", usage: { totalTokens: 17, complete: true } }]]);
});

test("a recorder that fails by itself aborts the open stream", async () => {
  const opened = Promise.withResolvers<undefined>();
  const recorder = new AnswerStore().recorder();
  recorder.record = async (_request, send) => {
    void send().catch(() => undefined);
    await opened.promise;
    throw lost;
  };
  const release = Promise.withResolvers<undefined>();
  const { send, signals } = turnOver(recorder, async function* () {
    opened.resolve(undefined);
    yield start();
    await release.promise;
  });
  const result = send().result();
  try {
    await opened.promise;
    await setImmediate();
    expect(signals[0]?.aborted).toBe(true);
  } finally {
    release.resolve(undefined);
  }
  await expect(result).resolves.toMatchObject(failed);
});

test("a source that ignores its cancellation keeps Pi waiting for a second at most", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const controller = new AbortController();
  const aborted = once(controller.signal, "abort");
  const release = Promise.withResolvers<undefined>();
  const { observation, send, emit } = turnOver(new AnswerStore().recorder(), async function* () {
    yield start();
    controller.abort(cancelled);
    await release.promise;
  });
  try {
    const result = send({ signal: controller.signal }).result();
    await aborted;
    await vi.advanceTimersByTimeAsync(1000);
    await expect(Promise.race([result, setImmediate("pending")])).resolves.toMatchObject({
      stopReason: "aborted",
      errorMessage: failed.errorMessage,
    });
    expect(observation.budget.failure).toBe(cancelled);
    expect(emit.mock.calls).toStrictEqual([[{ type: "usage", usage: { complete: false } }]]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    release.resolve(undefined);
    vi.useRealTimers();
  }
});

const tool = { name: "lookup", description: "Find", parameters: { type: "object" } };
const asked: Context = {
  systemPrompt: "Classify",
  tools: [tool],
  messages: [
    { role: "system", content: "", sections: { a: "first", b: "second" }, timestamp: 1 },
    { role: "user", content: "hi", timestamp: 1 },
  ],
};

test.each<[string, Context, Parameters<Stream>[2]]>([
  ["system prompt", { ...asked, systemPrompt: "Summarize" }, { reasoning: "low" }],
  ["tool schema", { ...asked, tools: [{ ...tool, parameters: { type: "string" } }] }, { reasoning: "low" }],
  ["reasoning level", asked, { reasoning: "high" }],
  [
    "order of sections",
    {
      ...asked,
      messages: [
        { role: "system", content: "", sections: { b: "second", a: "first" }, timestamp: 1 },
        ...asked.messages.slice(1),
      ],
    },
    { reasoning: "low" },
  ],
])("another %s is another request", async (_name, changed, options) => {
  const store = new AnswerStore();
  const events = () => eventsOf(start(), terminal(piMessage()));
  await turnOver(store.recorder(), events).send({ reasoning: "low" }, asked).result();
  const same = turnOver(store.recorder(), events);
  await same.send({ reasoning: "low" }, asked).result();
  expect([same.observation.budget.failure, same.signals]).toStrictEqual([undefined, []]);
  const { observation, send, signals } = turnOver(store.recorder(), events);
  await send(options, changed).result();
  expect(observation.budget.failure).toBe(mismatch);
  expect(signals).toHaveLength(0);
});
