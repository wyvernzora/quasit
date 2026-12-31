import { setImmediate, setTimeout as wait } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";
import {
  type AssistantMessage,
  fauxAssistantMessage as message,
  type FauxResponseStep,
  fauxToolCall as call,
  type Usage,
} from "@earendil-works/pi-ai";

import { codes, type DriverEvent, type JsonObject } from "@quasit/core";

import { SUBMIT } from "../../src/index.js";
import type { Observation } from "../../src/provider/observation.js";
import type { Recorder } from "../../src/provider/recording.js";
import type * as Send from "../../src/provider/send.js";
import { answer, engineFor, meter, query, read, reader, submit, withLookup } from "../support/engine.js";
import { setup } from "../support/fixture.js";
import { AnswerStore, mismatch } from "../support/recording.js";
import { scriptUsage } from "../support/script-usage.js";

const turn = vi.hoisted(() => ({
  recorder: undefined as Recorder | undefined,
  observation: undefined as Observation | undefined,
  delivered: 0,
  prepare: undefined as (() => Promise<void>) | undefined,
}));

// The session builds its observation itself, so the recorder is put on it on its way to the real function.
vi.mock("../../src/provider/send.js", async importOriginal => {
  const { sendObserved } = await importOriginal<typeof Send>();
  const recorded: typeof sendObserved = (observation, model, context, options) => {
    if (turn.recorder) {
      observation.recorder = turn.recorder;
    }
    turn.observation = observation;
    const { prepare } = turn;
    const transformHeaders = async <Headers>(headers: Headers) => {
      await prepare?.();
      return headers;
    };
    const stream = sendObserved(observation, model, context, prepare ? { ...options, transformHeaders } : options);
    void stream.result().then(() => turn.delivered++);
    return stream;
  };
  return { sendObserved: recorded };
});

const usage = { input: 7, output: 5, cacheRead: 4, cacheWrite: 3, totalTokens: 19 };

/** One run of the task in a new driver, as after a restart, with a count of all that reaches the provider or Pi. */
async function start(
  recorder: Recorder,
  responses: FauxResponseStep[],
  data: JsonObject = { data: "x" },
  usages: Partial<Usage>[] = responses.map(() => usage),
) {
  turn.recorder = recorder;
  turn.observation = undefined;
  turn.delivered = 0;
  const { provider, runtime, pi } = await setup({}, 48000);
  // Small counts, so that Pi compacts for the size of a tool's result alone.
  scriptUsage(pi, ...usages);
  provider.setResponses(responses);
  const reserve = vi.fn();
  const execute = vi.fn(() => Promise.resolve(data));
  const engine = engineFor(meter(runtime, reserve), [withLookup], [{ contract: reader, execute }]);
  const events: DriverEvent[] = [];
  const result = engine.invoke("classify", query, { onEvent: event => events.push(event) });
  result.catch(() => undefined);
  const counts = () => ({
    streams: provider.state.callCount,
    reservations: reserve.mock.calls.length,
    usage: events.filter(event => event.type === "usage").length,
    delivered: turn.delivered,
    tools: execute.mock.calls.length,
  });
  const reasons = () => events.flatMap(event => (event.type === "retry" ? [event.reason] : []));
  return { result, counts, reasons, events, stats: () => runtime.stats() };
}

test("gives Pi nothing before the answer is accepted, and replays to the same next request", async () => {
  const store = new AnswerStore();
  const received = Promise.withResolvers<undefined>();
  const accepted = Promise.withResolvers<undefined>();
  const recorder = store.recorder(async () => {
    received.resolve(undefined);
    await accepted.promise;
  });
  const first = await start(recorder, [read(), submit()]);
  await received.promise;
  for (let turns = 0; turns < 20; turns++) {
    await setImmediate();
  }
  expect(first.counts()).toStrictEqual({ streams: 1, reservations: 1, usage: 1, delivered: 0, tools: 0 });
  expect(first.events.map(event => event.type)).toStrictEqual(["usage"]);
  accepted.resolve(undefined);
  await expect(first.result).resolves.toMatchObject({ output: answer });
  expect(first.counts()).toStrictEqual({ streams: 2, reservations: 2, usage: 2, delivered: 2, tools: 1 });

  const { requests } = store;
  expect(requests.map(request => request.attempt)).toStrictEqual([0, 1]);
  const second = await start(store.recorder(), []);
  await expect(second.result).resolves.toMatchObject({ output: answer });
  expect(store.requests).toStrictEqual(requests);
  expect(second.counts()).toStrictEqual({ streams: 0, reservations: 0, usage: 0, delivered: 2, tools: 1 });
});

test("a request that differs from the saved one is fatal, and nothing is sent in its place", async () => {
  const store = new AnswerStore();
  await (
    await start(store.recorder(), [read(), submit()])
  ).result;
  const changed = await start(store.recorder(), [submit()], { data: "y" });
  await expect(changed.result).rejects.toMatchObject({ code: codes.provider });
  expect(turn.observation?.fatal?.error).toBe(mismatch);
  expect(store.requests).toHaveLength(2);
  // Pi gets the replayed answer and one error, and does not retry on the text of the original.
  expect(changed.counts()).toStrictEqual({ streams: 0, reservations: 0, usage: 0, delivered: 2, tools: 1 });
  expect(changed.reasons()).toStrictEqual([]);
});

test("an answer that cannot be saved is fatal, and its tool call is neither made nor failed", async () => {
  const lost = new Error("connect ECONNREFUSED 127.0.0.1:5432");
  const run = await start(
    new AnswerStore().recorder(() => Promise.reject(lost)),
    [read(), submit()],
  );
  await expect(run.result).rejects.toMatchObject({ code: codes.provider });
  expect(turn.observation?.fatal?.error).toBe(lost);
  expect(run.counts()).toStrictEqual({ streams: 1, reservations: 1, usage: 1, delivered: 1, tools: 0 });
  expect(run.reasons()).toStrictEqual([]);
});

/** Pi waits two seconds before its first retry. */
function skipBackoff() {
  const wait = globalThis.setTimeout;
  const spy = vi.spyOn(globalThis, "setTimeout");
  spy.mockImplementation((run: () => void, ms?: number) => wait(run, ms === 2000 ? 0 : ms));
  onTestFinished(() => {
    spy.mockRestore();
  });
}

test("records retries, summaries and repairs as attempts of their own, each counted once", async () => {
  skipBackoff();
  const store = new AnswerStore();
  const transient = () => message("partial", { stopReason: "error", errorMessage: "503 Service Unavailable" });
  const responses = [
    transient(),
    read(),
    transient(),
    message("summary"),
    message(call(SUBMIT, { category: "invalid" })),
    submit(),
  ];
  const long = { data: "x".repeat(160_000) };
  const first = await start(store.recorder(), responses, long);
  await expect(first.result).resolves.toMatchObject({ output: answer });
  // Two of them end as an error of the provider.
  const reported = first.events.flatMap(event => (event.type === "usage" ? [event.usage] : []));
  expect(reported).toStrictEqual(responses.map(() => ({ ...usage, complete: true })));
  const { requests } = store;
  expect(requests.map(({ attempt, summary }) => [attempt, summary])).toStrictEqual([
    [0, false],
    [1, false],
    [2, true],
    [3, true],
    [4, false],
    [5, false],
  ]);
  expect(first.counts()).toStrictEqual({ streams: 6, reservations: 6, usage: 6, delivered: 6, tools: 1 });
  expect(first.reasons()).toStrictEqual(["provider", "compaction", "provider", "validation"]);

  const second = await start(store.recorder(), [], long);
  await expect(second.result).resolves.toMatchObject({ output: answer });
  expect(store.requests).toStrictEqual(requests);
  expect(second.counts()).toStrictEqual({ streams: 0, reservations: 0, usage: 0, delivered: 6, tools: 1 });
  expect(second.reasons()).toStrictEqual(first.reasons());
  const { inputTokens, outputTokens } = first.stats();
  expect({ inputTokens, outputTokens }).toStrictEqual({ inputTokens: 6 * 14, outputTokens: 6 * 5 });
  expect(second.stats()).toMatchObject({ inputTokens, outputTokens });
});

test("a replay compacts where the first run did, though its answers were saved long before", async () => {
  const store = new AnswerStore();
  // Each answer is stamped when it is asked for, and later than Pi's last compaction.
  const responses = [read, () => message("summary"), () => message("x"), () => message("summary"), () => submit()].map(
    respond => async () => {
      await wait(5);
      return respond();
    },
  );
  const long = { data: "x".repeat(160_000) };
  const large = { ...usage, input: 40_000, totalTokens: 40_012 };
  const first = await start(store.recorder(), responses, long, [usage, usage, large, usage, usage]);
  await expect(first.result).resolves.toMatchObject({ output: answer });
  const { requests } = store;
  expect(requests.map(({ summary }) => summary)).toStrictEqual([false, true, false, true, false]);
  const second = await start(store.recorder(), [], long);
  await second.result.catch(() => undefined);
  expect(store.requests.map(({ summary }) => summary)).toStrictEqual([false, true, false, true, false]);
  expect(store.requests).toStrictEqual(requests);
  await expect(second.result).resolves.toMatchObject({ output: answer });
  expect(second.counts()).toMatchObject({ streams: 0, reservations: 0, usage: 0 });
});

/** About half the replays of the last two cases differed when an answer could get the time of a compaction. */
const replays = 40;
const none = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };
const large = { ...usage, input: 40_000, totalTokens: 40_012 };

test.each<[string, AssistantMessage[], Partial<Usage>[], boolean[]]>([
  // Without usage, "a" makes Pi estimate from the answer that called the tool. The size of "b" is its own.
  [
    "an answer kept by a compaction",
    [read(), message("summary"), message("a"), message("b"), message("summary"), submit()],
    [usage, usage, none, large, usage, usage],
    [false, true, false, false, true, false],
  ],
  // Pi makes no compaction of the second summary of either, and asks again.
  [
    "a summary that is cut off",
    [read(), message("summary"), message("a"), message("part", { stopReason: "length" }), message("summary"), submit()],
    [usage, usage, large, usage, usage, usage],
    [false, true, false, true, true, false],
  ],
  [
    "a summary that calls a tool",
    [read(), message("summary"), message("a"), read(), message("summary"), submit()],
    [usage, usage, large, usage, usage, usage],
    [false, true, false, true, true, false],
  ],
])("each replay asks for what the first run did after %s", async (_name, responses, usages, summaries) => {
  const store = new AnswerStore();
  const long = { data: "x".repeat(160_000) };
  // As a provider, which takes more than a millisecond for an answer.
  const slow = responses.map(response => async () => {
    await wait(5);
    return response;
  });
  const first = await start(store.recorder(), slow, long, usages);
  await expect(first.result).resolves.toMatchObject({ output: answer });
  const { requests } = store;
  expect(requests.map(({ summary }) => summary)).toStrictEqual(summaries);
  for (let replay = 0; replay < replays; replay++) {
    const again = await start(store.recorder(), [], long);
    await again.result.catch(() => undefined);
    expect(store.requests.map(({ summary }) => summary)).toStrictEqual(summaries);
    expect(store.requests).toStrictEqual(requests);
    await expect(again.result).resolves.toMatchObject({ output: answer });
    expect(again.counts()).toMatchObject({ streams: 0, reservations: 0, usage: 0 });
  }
});

test("a request still being prepared when its recorder fails is neither reserved nor sent", async () => {
  const preparing = Promise.withResolvers<undefined>();
  const prepared = Promise.withResolvers<undefined>();
  turn.prepare = async () => {
    preparing.resolve(undefined);
    await prepared.promise;
  };
  onTestFinished(() => {
    turn.prepare = undefined;
  });
  const lost = new Error("the store is gone");
  const recorder = new AnswerStore().recorder();
  recorder.record = async (_request, send) => {
    void send().catch(() => undefined);
    await preparing.promise;
    throw lost;
  };
  const run = await start(recorder, [submit()]);
  await preparing.promise;
  await setImmediate();
  expect(turn.observation?.fatal?.error).toBe(lost);
  prepared.resolve(undefined);
  await expect(run.result).rejects.toMatchObject({ code: codes.provider });
  expect(run.counts()).toMatchObject({ streams: 0, reservations: 0, usage: 0 });
});
