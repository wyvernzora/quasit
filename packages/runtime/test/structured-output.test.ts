import { expect, test, vi } from "vitest";
import {
  fauxAssistantMessage as message,
  fauxToolCall as call,
  fauxText,
  getCurrentTools,
} from "@earendil-works/pi-ai";

import { type Update, codes, SUBMIT } from "../src/index.js";

import { config, outputSchema, tool, setup } from "./fixture.js";

test("complete tool batches and raw validation precede effects, only the first valid submission terminates", async () => {
  const { runtime, provider } = await setup({ limits: { maxCorrections: 6 } });
  const execute = vi.fn(() => 0);
  const updates: Update[] = [];
  const valid = call(SUBMIT, { count: 1 });
  const feedback: string[] = [];
  provider.setResponses([
    message([call("lookup", {}), valid]),
    message([valid, call(SUBMIT, { count: 2 })]),
    message(call(SUBMIT, { count: "1" })),
    ctx => {
      feedback.push(JSON.stringify(ctx.messages.at(-1)));
      return message(call(SUBMIT, { count: 1, extra: true }));
    },
    message({ ...call(SUBMIT, {}), argumentsError: "broken JSON" }),
    message('{"count":1}'),
    ctx => {
      feedback.push(JSON.stringify(getCurrentTools(ctx.messages)));
      return message([fauxText("Working..."), call(SUBMIT, { count: 42 }), fauxText("Done")]);
    },
    message("unexpected continuation"),
  ]);
  const result = await runtime.run({
    ...config,
    prompt: "count",
    tools: [tool(execute)],
    outputSchema,
    onUpdate: event => updates.push(event),
  });
  expect(result).toHaveProperty("output", { count: 42 });
  expect(provider.state.callCount).toBe(7);
  expect(execute).not.toHaveBeenCalled();
  expect(feedback[0]).toContain("/count");
  expect(feedback[1]).toContain(SUBMIT);
  expect(updates.some(u => u.type === "text")).toBe(true);
  expect(runtime.stats()).toMatchObject({
    active: 0,
    closed: 1,
    retries: { batch: 2, validation: 3, missing: 1 },
  });
});

test("rejects invalid schemas and duplicate or reserved tools before inference and bounds retries", async () => {
  const { runtime, provider } = await setup();
  const lookup = tool(() => null);
  for (const tools of [[lookup, lookup], [{ ...lookup, name: SUBMIT }]]) {
    await expect(runtime.createSession({ ...config, tools })).rejects.toMatchObject({
      code: codes.invalid,
    });
  }
  for (const schema of [
    { type: "array" },
    { type: "object", $ref: "https://example.invalid" },
    { type: "object", properties: { a: { pattern: "x" } } },
  ]) {
    await expect(runtime.run({ ...config, prompt: "test", outputSchema: schema })).rejects.toMatchObject({
      code: codes.invalid,
    });
  }
  expect(provider.state.callCount).toBe(0);
  provider.setResponses([message("missing"), message("missing"), message("unexpected")]);
  await expect(runtime.run({ ...config, prompt: "test", outputSchema, maxCorrections: 1 })).rejects.toMatchObject({
    code: codes.structured,
  });
  expect(provider.state.callCount).toBe(2);
  expect(runtime.stats().active).toBe(0);
});

test("malformed arguments cannot turn into a valid empty object", async () => {
  const { runtime, provider } = await setup();
  provider.setResponses([
    message({ ...call(SUBMIT, {}), argumentsError: "malformed" }),
    message(call(SUBMIT, { corrected: true })),
  ]);
  const result = await runtime.run({ ...config, prompt: "go", outputSchema: { type: "object" } });
  expect(result).toHaveProperty("output", { corrected: true });
  expect(provider.state.callCount).toBe(2);
});

test("a partial submission on a failed stream uses provider retry, not structured correction", async () => {
  const { runtime, provider } = await setup();
  provider.setResponses([
    message(call(SUBMIT, {}), { stopReason: "error", errorMessage: "503 Service Unavailable" }),
    message(call(SUBMIT, { count: 2 })),
  ]);
  await expect(
    runtime.run({ ...config, prompt: "count", outputSchema, maxCorrections: 0, maxToolCalls: 1 }),
  ).resolves.toHaveProperty("output", { count: 2 });
  expect(provider.state.callCount).toBe(2);
  expect(runtime.stats().retries).toMatchObject({ provider: 1, validation: 0 });
});

test.each([null, false, 0, ""])("a malformed output schema (%j) cannot fall back to plain text", async value => {
  const { runtime, provider } = await setup();
  const execute = vi.fn(() => "unexpected");
  provider.setResponses([message(call("lookup", {})), message("plain text")]);
  // @ts-expect-error Exercise the JavaScript API with an invalid value.
  const task = runtime.run({ ...config, prompt: "go", tools: [tool(execute)], outputSchema: value });
  await expect(task).rejects.toMatchObject({ code: codes.invalid });
  expect(provider.state.callCount).toBe(0);
  expect(execute).not.toHaveBeenCalled();
});
