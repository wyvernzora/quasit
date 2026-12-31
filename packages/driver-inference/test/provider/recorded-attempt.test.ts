import { once } from "node:events";
import { setImmediate } from "node:timers/promises";

import { expect, test, vi } from "vitest";
import {
  type AssistantMessageEvent,
  type Context,
  isContextOverflow,
  isRetryableAssistantError,
  normalizeContext,
} from "@earendil-works/pi-ai";

import { codes, QuasitError } from "@quasit/core";

import { limitsFor } from "../../src/driver/limits.js";
import type { Observation, Stream } from "../../src/provider/observation.js";
import type { Recorder } from "../../src/provider/recording.js";
import { sendObserved } from "../../src/provider/send.js";
import { Budget } from "../../src/turn/budget.js";
import { AnswerStore, mismatch } from "../support/recording.js";
import { eventsOf, piMessage, start, terminal } from "../support/response.js";

const model = { id: "faux-1", provider: "faux", api: "faux-api" } as Parameters<Stream>[0];
const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 1 }] });
const partial = piMessage({ stopReason: "pending", content: [] });
const delta: AssistantMessageEvent = { type: "text_delta", contentIndex: 0, delta: "x".repeat(50), partial };

/** The session's side of one turn, over a provider that asks for the reservation before it answers, as Pi does. */
function turnOver(recorder: Recorder, events: () => AsyncIterable<AssistantMessageEvent>) {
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
    recorder,
  };
  const send = (options?: Parameters<Stream>[2], asked: Context = context) =>
    sendObserved(observation, model, asked, options);
  return { observation, send, signals, emit, reserveModelRequest, providerAuthFailure };
}

const broken = new Error("terminated");
const failed = { stopReason: "error", errorMessage: "Model answer was not recorded", content: [] };

test.each([
  ["ends without an answer", { reason: "incomplete" }, () => eventsOf(start(), delta)],
  [
    "ends as aborted",
    { reason: "incomplete" },
    () => eventsOf(start(), delta, terminal(piMessage({ stopReason: "aborted" }))),
  ],
  ["passes its bounds", { reason: "limit" }, () => eventsOf(start(), delta, delta, terminal(piMessage()))],
  [
    "breaks",
    broken,
    async function* () {
      yield* eventsOf(start(), delta);
      throw broken;
    },
  ],
])("a stream that %s is fatal, saves nothing and allows no other request", async (_name, cause, events) => {
  const store = new AnswerStore();
  const recorder = { ...store.recorder(), bounds: { maxDeltaBytes: 80, maxResponseBytes: 10_000 } };
  const { observation, send, signals, emit } = turnOver(recorder, events);
  const message = await send().result();
  expect(message).toMatchObject(failed);
  expect([isRetryableAssistantError(message), isContextOverflow(message)]).toStrictEqual([false, false]);
  if (cause === broken) {
    expect(observation.fatal?.error).toBe(broken);
  } else {
    expect(observation.fatal?.error).toMatchObject(cause);
  }
  expect(store.saved.size).toBe(0);
  expect(emit).toHaveBeenCalledOnce();
  expect(signals[0]?.aborted).toBe(true);
  expect(() => send()).toThrow("Model answer was not recorded");
  expect(signals).toHaveLength(1);
});

test("a cancelled request keeps the reason of its cancellation and ends as aborted", async () => {
  const store = new AnswerStore();
  const controller = new AbortController();
  const reason = new QuasitError(codes.cancelled, "Prompt cancelled");
  const { observation, send, emit } = turnOver(store.recorder(), async function* () {
    yield await Promise.resolve(start());
    controller.abort(reason);
    yield terminal(piMessage({ stopReason: "error", errorMessage: "terminated" }));
  });
  await expect(send({ signal: controller.signal }).result()).resolves.toMatchObject({ stopReason: "aborted" });
  expect(observation.fatal?.error).toBe(reason);
  expect(store.saved.size).toBe(0);
  expect(emit).toHaveBeenCalledOnce();
});

test("a refused reservation is no answer of the provider", async () => {
  const store = new AnswerStore();
  const { observation, send, emit, reserveModelRequest } = turnOver(store.recorder(), () => eventsOf());
  const denied = new QuasitError(codes.limit, "budget exhausted");
  reserveModelRequest.mockImplementation(() => {
    throw denied;
  });
  await expect(send().result()).resolves.toMatchObject(failed);
  expect(observation.fatal?.error).toBe(denied);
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
  expect(observation.fatal?.error).toMatchObject({ message: "A model request can be sent only once" });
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
    expect(observation).not.toHaveProperty("fatal");
  }
  expect(first.providerAuthFailure).toHaveBeenCalledTimes(category === "auth" ? 1 : 0);
  expect(second.providerAuthFailure).not.toHaveBeenCalled();
  expect(second.signals).toHaveLength(0);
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
  expect(harness.observation.fatal?.error).toBe(cancelled);
  expect(store.saved.size).toBe(0);
});

test("an answer saved while its turn is cancelled is not given to Pi", async () => {
  const controller = new AbortController();
  const store = new AnswerStore();
  const recorder = store.recorder(() => {
    controller.abort(cancelled);
    return Promise.resolve();
  });
  const { observation, send } = turnOver(recorder, () => eventsOf(start(), terminal(piMessage())));
  await expect(send({ signal: controller.signal }).result()).resolves.toMatchObject({ content: [] });
  expect(observation.fatal?.error).toBe(cancelled);
});

test("an answer whose turn is cancelled just before its delivery is not given to Pi", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const controller = new AbortController();
  const accepted = Promise.withResolvers<undefined>();
  const recorder = new AnswerStore().recorder(() => {
    accepted.resolve(undefined);
    return Promise.resolve();
  });
  const { observation, send } = turnOver(recorder, () => eventsOf(start(), terminal(piMessage())));
  try {
    const result = send({ signal: controller.signal }).result();
    await accepted.promise;
    await setImmediate();
    controller.abort(cancelled);
    vi.setSystemTime(Date.now() + 1);
    await result;
    expect(observation.fatal?.error).toBe(cancelled);
  } finally {
    vi.useRealTimers();
  }
});

test("a cancelled turn keeps its reason when the stream breaks on it", async () => {
  const controller = new AbortController();
  const { observation, send } = turnOver(new AnswerStore().recorder(), async function* () {
    yield await Promise.resolve(start());
    controller.abort(cancelled);
    throw broken;
  });
  await expect(send({ signal: controller.signal }).result()).resolves.toMatchObject({ stopReason: "aborted" });
  expect(observation.fatal?.error).toBe(cancelled);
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
  expect(observation.fatal?.error).toBe(cancelled);
  expect(signals).toHaveLength(0);
});

const lost = new Error("the store is gone");

test("a recorder that has failed can no longer send", async () => {
  let retained: (() => Promise<unknown>) | undefined;
  const recorder = new AnswerStore().recorder();
  recorder.record = (_request, send) => {
    retained = send;
    return Promise.reject(lost);
  };
  const { send, signals, reserveModelRequest } = turnOver(recorder, () => eventsOf(start(), terminal(piMessage())));
  await expect(send().result()).resolves.toMatchObject(failed);
  await retained?.().catch(() => undefined);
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
  expect(observation.fatal?.error).toBe(lost);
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
    expect(observation.fatal?.error).toBe(cancelled);
    expect(emit.mock.calls).toStrictEqual([[{ type: "usage", usage: { complete: false } }]]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    release.resolve(undefined);
    vi.useRealTimers();
  }
});

test.each([
  ...stops.filter(([name]) => name !== "cancellation"),
  [
    "turn allowance",
    ({ observation }: Harness) => {
      observation.budget = new Budget(limitsFor({ maxTurns: 1 }), vi.fn(), vi.fn());
      observation.budget.beginRequest();
    },
  ] as const,
])("a request refused for the %s before it starts is kept for the host", (_name, stop) => {
  const harness = turnOver(new AnswerStore().recorder(), () => eventsOf());
  stop(harness, new AbortController());
  let thrown: unknown;
  try {
    harness.send();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(QuasitError);
  expect(harness.observation.fatal?.error).toBe(thrown);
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
  expect([same.observation.fatal, same.signals]).toStrictEqual([undefined, []]);
  const { observation, send, signals } = turnOver(store.recorder(), events);
  await send(options, changed).result();
  expect(observation.fatal?.error).toBe(mismatch);
  expect(signals).toHaveLength(0);
});
