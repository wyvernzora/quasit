import { setImmediate, setTimeout as wait } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";
import {
  type AssistantMessage,
  fauxAssistantMessage as message,
  type FauxResponseStep,
  fauxText,
  fauxToolCall as call,
  type Usage,
} from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import { codes, type DriverEvent, type JsonObject } from "@quasit/core";

import { SUBMIT } from "../../src/index.js";
import type { InferenceDriver } from "../../src/driver/runtime.js";
import type { ModelRecorder } from "../../src/driver/recorder.js";
import { answer, lookup, meter, query, read, reader, submit, withLookup } from "../support/classifier.js";
import { evaluatorFor } from "../support/evaluation.js";
import { setup } from "../support/fixture.js";
import { AnswerStore, mismatch } from "../support/recording.js";
import { scriptUsage } from "../support/script-usage.js";

/** A host that passes its recorder, and sees what each task fails with before the run replaces it. */
function recordedBy(recorder: ModelRecorder, runtime: InferenceDriver, failures: unknown[]): InferenceDriver {
  return {
    ...runtime,
    async open(artifact, contract, invocation) {
      const execution = await runtime.open(artifact, contract, { ...invocation, recorder });
      const run = async (input: JsonObject) => {
        try {
          return await execution.run(input);
        } catch (error) {
          failures.push(error);
          throw error;
        }
      };
      return { ...execution, run };
    },
  };
}

const usage = { input: 7, output: 5, cacheRead: 4, cacheWrite: 3, totalTokens: 19 };

interface Scene {
  data?: JsonObject;
  usages?: Partial<Usage>[];
  reserve?: () => void;
  arrange?: (pi: ModelRuntime) => void;
}

/** One run of the task in a new driver, as after a restart, with a count of all that reaches the provider. */
async function start(
  recorder: ModelRecorder,
  responses: FauxResponseStep[],
  { data = { data: "x" }, usages = responses.map(() => usage), reserve = vi.fn(), arrange }: Scene = {},
) {
  const { provider, runtime, pi } = await setup({ limits: { maxCorrections: 3 } }, 48000);
  // Small counts, so that Pi compacts for the size of a tool's result alone.
  scriptUsage(pi, ...usages);
  arrange?.(pi);
  provider.setResponses(responses);
  const failures: unknown[] = [];
  const execute = vi.fn(() => Promise.resolve(data));
  const reserved = vi.fn(reserve);
  const driver = recordedBy(recorder, runtime, failures);
  const { evaluate } = evaluatorFor(meter(driver, reserved), [withLookup], [{ contract: reader, execute }]);
  const events: DriverEvent[] = [];
  const result = evaluate("classify", query, { onEvent: event => events.push(event) });
  result.catch(() => undefined);
  const counts = () => ({
    streams: provider.state.callCount,
    reservations: reserved.mock.calls.length,
    usage: events.filter(event => event.type === "usage").length,
    tools: execute.mock.calls.length,
  });
  const reasons = () => events.flatMap(event => (event.type === "retry" ? [event.reason] : []));
  return { result, counts, reasons, events, failures, stats: () => runtime.stats() };
}

/** A later run of the task, for which there are no credentials, no allowance and no provider. */
async function replay(recorder: ModelRecorder, data?: JsonObject) {
  const refuse = vi.fn(() => {
    throw new Error("A replay asks for nothing");
  });
  const arrange = (pi: ModelRuntime) => {
    vi.spyOn(pi, "hasConfiguredAuth").mockReturnValue(false);
    for (const asked of ["checkAuth", "getAuth", "streamSimple"] as const) {
      vi.spyOn(pi, asked).mockImplementation(refuse);
    }
  };
  const run = await start(recorder, [], { ...(data && { data }), reserve: refuse, arrange });
  await run.result.catch(() => undefined);
  expect(refuse).not.toHaveBeenCalled();
  return run;
}

test("gives Pi nothing before the answer is accepted, and replays to the same next request", async () => {
  const store = new AnswerStore();
  const received = Promise.withResolvers<undefined>();
  const accepted = Promise.withResolvers<undefined>();
  const recorder = store.recorder(async () => {
    received.resolve(undefined);
    await accepted.promise;
  });
  const first = await start(recorder, [message([fauxText("so"), call(lookup.alias, { count: 1 })]), submit()]);
  await received.promise;
  for (let turns = 0; turns < 20; turns++) {
    await setImmediate();
  }
  expect(first.counts()).toStrictEqual({ streams: 1, reservations: 1, usage: 1, tools: 0 });
  // The usage is that of the request. Pi has neither a text, a call nor the usage of an answer.
  expect(first.events.map(event => event.type)).toStrictEqual(["usage"]);
  expect(first.stats()).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  accepted.resolve(undefined);
  await expect(first.result).resolves.toEqual(answer);
  expect(first.counts()).toStrictEqual({ streams: 2, reservations: 2, usage: 2, tools: 1 });

  const { requests } = store;
  expect(requests.map(request => request.attempt)).toStrictEqual([0, 1]);
  const second = await replay(store.recorder());
  await expect(second.result).resolves.toEqual(answer);
  expect(store.requests).toStrictEqual(requests);
  expect(second.counts()).toStrictEqual({ streams: 0, reservations: 0, usage: 0, tools: 1 });
});

test("a request that differs from the saved one ends the task for the host, and nothing is sent in its place", async () => {
  const store = new AnswerStore();
  await (
    await start(store.recorder(), [read(), submit()])
  ).result;
  const changed = await replay(store.recorder(), { data: "y" });
  expect(changed.failures).toStrictEqual([mismatch]);
  expect(changed.failures[0]).toBe(mismatch);
  // Pi does not retry on the text of the original.
  expect(store.requests).toHaveLength(2);
  expect(changed.counts()).toStrictEqual({ streams: 0, reservations: 0, usage: 0, tools: 1 });
  expect(changed.reasons()).toStrictEqual([]);
});

test("an answer that cannot be saved ends the task for the host, and its tool call is neither made nor failed", async () => {
  // Its text is that of a failed credential, which only the provider can tell of.
  const lost = new Error("401 from the store");
  const run = await start(
    new AnswerStore().recorder(() => Promise.reject(lost)),
    [read(), submit()],
  );
  await expect(run.result).rejects.toMatchObject({ code: codes.internal });
  expect(run.failures[0]).toBe(lost);
  expect(run.counts()).toStrictEqual({ streams: 1, reservations: 1, usage: 1, tools: 0 });
  expect(run.stats()).toMatchObject({ providerAuthFailures: 0 });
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
    message({ ...call(SUBMIT, {}), argumentsError: "Unexpected end of JSON input" }),
    message("No submission"),
    submit(),
  ];
  const long = { data: "x".repeat(160_000) };
  const first = await start(store.recorder(), responses, { data: long });
  await expect(first.result).resolves.toEqual(answer);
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
    [6, false],
    [7, false],
  ]);
  expect(first.counts()).toStrictEqual({ streams: 8, reservations: 8, usage: 8, tools: 1 });
  const corrections = ["validation", "validation", "missing"];
  expect(first.reasons()).toStrictEqual(["provider", "compaction", "provider", ...corrections]);

  const second = await replay(store.recorder(), long);
  await expect(second.result).resolves.toEqual(answer);
  expect(store.requests).toStrictEqual(requests);
  expect(second.counts()).toStrictEqual({ streams: 0, reservations: 0, usage: 0, tools: 1 });
  expect(second.reasons()).toStrictEqual(first.reasons());
  const { inputTokens, outputTokens } = first.stats();
  expect({ inputTokens, outputTokens }).toStrictEqual({ inputTokens: 8 * 14, outputTokens: 8 * 5 });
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
  const first = await start(store.recorder(), responses, {
    data: long,
    usages: [usage, usage, large, usage, usage],
  });
  await expect(first.result).resolves.toEqual(answer);
  const { requests } = store;
  expect(requests.map(({ summary }) => summary)).toStrictEqual([false, true, false, true, false]);
  const second = await replay(store.recorder(), long);
  expect(store.requests.map(({ summary }) => summary)).toStrictEqual([false, true, false, true, false]);
  expect(store.requests).toStrictEqual(requests);
  await expect(second.result).resolves.toEqual(answer);
  expect(second.counts()).toMatchObject({ streams: 0, reservations: 0, usage: 0 });
});

/** About half the replays of the last two cases differed when an answer could get the time of a compaction. */
const replays = 3;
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
  const first = await start(store.recorder(), slow, { data: long, usages });
  await expect(first.result).resolves.toEqual(answer);
  const { requests } = store;
  expect(requests.map(({ summary }) => summary)).toStrictEqual(summaries);
  for (let nth = 0; nth < replays; nth++) {
    const again = await replay(store.recorder(), long);
    expect(store.requests.map(({ summary }) => summary)).toStrictEqual(summaries);
    expect(store.requests).toStrictEqual(requests);
    await expect(again.result).resolves.toEqual(answer);
    expect(again.counts()).toMatchObject({ streams: 0, reservations: 0, usage: 0 });
  }
});

test("a request still being prepared when its recorder fails is neither reserved nor sent", async () => {
  const preparing = Promise.withResolvers<undefined>();
  const prepared = Promise.withResolvers<undefined>();
  const arrange = (pi: ModelRuntime) => {
    const getAuth = pi.getAuth.bind(pi);
    vi.spyOn(pi, "getAuth").mockImplementation(async (...asked: Parameters<typeof getAuth>) => {
      preparing.resolve(undefined);
      await prepared.promise;
      return getAuth(...asked);
    });
  };
  const lost = new Error("the store is gone");
  const recorder = new AnswerStore().recorder();
  recorder.record = async (_request, send) => {
    void send().catch(() => undefined);
    await preparing.promise;
    throw lost;
  };
  const run = await start(recorder, [submit()], { arrange });
  await preparing.promise;
  await setImmediate();
  prepared.resolve(undefined);
  await expect(run.result).rejects.toMatchObject({ code: codes.internal });
  expect(run.failures[0]).toBe(lost);
  expect(run.counts()).toMatchObject({ streams: 0, reservations: 0, usage: 0 });
});

test("a request that could not be sent for want of credentials is no answer to save", async () => {
  const store = new AnswerStore();
  const arrange = (pi: ModelRuntime) => {
    vi.spyOn(pi, "hasConfiguredAuth").mockReturnValue(false);
    vi.spyOn(pi, "checkAuth").mockResolvedValue(undefined);
    vi.spyOn(pi, "getAuth").mockResolvedValue(undefined);
  };
  const run = await start(store.recorder(), [submit()], { arrange });
  await expect(run.result).rejects.toMatchObject({ code: codes.provider });
  expect(run.failures).toMatchObject([{ message: "Provider authentication failed. Check the provider credentials." }]);
  expect(store.saved.size).toBe(0);
  expect(run.counts()).toStrictEqual({ streams: 0, reservations: 0, usage: 0, tools: 0 });
  expect(run.stats()).toMatchObject({ providerAuthFailures: 1 });
});
