import { expect, test } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import type { TokenUsage } from "@quasit/core";

import { SUBMIT } from "../../src/index.js";
import type { Update } from "../../src/driver/result.js";
import { config, outputSchema, setup } from "../support/fixture.js";
import { scriptUsage } from "../support/script-usage.js";

const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };
const first = { input: 10, output: 5, cacheRead: 2, cacheWrite: 3, totalTokens: 20 };
const second = { input: 7, output: 4, cacheRead: 9, cacheWrite: 1, totalTokens: 21 };

test("run totals preserve token categories through a provider retry and a structured correction", async () => {
  const { runtime, provider, pi } = await setup();
  scriptUsage(
    pi,
    { ...first, reasoning: 2, cacheWrite1h: 1 },
    { ...second, reasoning: 1 },
    { ...first, imageOutput: 3 },
  );
  provider.setResponses([
    message("partial", { stopReason: "error", errorMessage: "503 Service Unavailable" }),
    message(call(SUBMIT, { count: "1" })),
    message(call(SUBMIT, { count: 1 })),
  ]);
  const events: Update[] = [];
  const result = await runtime.run({ ...config, prompt: "count", outputSchema, onUpdate: event => events.push(event) });
  const usage: TokenUsage = {
    input: 27,
    output: 14,
    cacheRead: 13,
    cacheWrite: 7,
    totalTokens: 61,
    reasoning: 3,
    cacheWrite1h: 1,
    imageOutput: 3,
    complete: true,
  };
  expect(result).toStrictEqual({ type: "structured", output: { count: 1 }, usage });
  expect(events.filter(event => event.type === "usage")).toEqual([
    { type: "usage", input: 15, output: 5 },
    { type: "usage", input: 17, output: 4 },
    { type: "usage", input: 15, output: 5 },
  ]);
  expect(runtime.stats()).toMatchObject({ inputTokens: 47, outputTokens: 14, retries: { provider: 1, validation: 1 } });
});

test("overlapping sessions and successive prompts on one session keep independent counts", async () => {
  const { runtime, provider, pi } = await setup();
  const started = Promise.withResolvers<boolean>();
  const resume = Promise.withResolvers<string>();
  scriptUsage(pi, first, second, { ...zero, reasoning: 0 });
  provider.setResponses([
    async () => {
      started.resolve(true);
      return message(await resume.promise);
    },
    message("second"),
    message("zero"),
  ]);
  const session = await runtime.createSession(config);
  const pending = session.prompt({ prompt: "first" });
  await started.promise;
  const other = await runtime.run({ ...config, prompt: "second" });
  resume.resolve("first");
  expect(other.usage).toEqual({ ...second, complete: true });
  await expect(pending).resolves.toStrictEqual({ type: "text", text: "first", usage: { ...first, complete: true } });
  const next = await session.prompt({ prompt: "again" });
  expect(next.usage).toStrictEqual({ ...zero, reasoning: 0, complete: true });
  await session.close();
});

test("absent usage stays unknown and partial reports keep only known counts", async () => {
  const { runtime, provider, pi } = await setup();
  scriptUsage(pi, {}, { output: 4 }, {}, second);
  provider.setResponses([message("absent"), message("partial"), message("retry"), message(call(SUBMIT, { count: 1 }))]);
  const run = () => runtime.run({ ...config, prompt: "go" });
  await expect(run()).resolves.toStrictEqual({ type: "text", text: "absent" });
  expect((await run()).usage).toStrictEqual({ output: 4, complete: false });
  const result = await runtime.run({ ...config, prompt: "count", outputSchema });
  expect(result.usage).toStrictEqual({ ...second, complete: false });
});
