import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { codes } from "@quasit/core";
import { inferenceLimits } from "@quasit/driver-inference";

import { config, tool, setup } from "../support/fixture.js";

test("enforces model, tool and output ceilings before another request or effect", async () => {
  const { runtime, provider } = await setup({
    limits: { maxTurns: 1, maxToolCalls: 1, maxOutputBytes: 512 },
  });
  const execute = vi.fn(() => 0);
  provider.setResponses([
    message([call("lookup", {}), call("lookup", {})]),
    message("a".repeat(800)),
    message(call("lookup", {})),
    message("unexpected"),
  ]);
  const run = () =>
    runtime.run({
      ...config,
      prompt: "go",
      tools: [tool(execute)],
      maxTurns: 100,
      maxToolCalls: 50,
    });
  await expect(run()).rejects.toMatchObject({ code: codes.limit });
  expect(execute).not.toHaveBeenCalled();
  await expect(run()).rejects.toMatchObject({ code: codes.limit });
  await expect(run()).rejects.toMatchObject({ code: codes.limit });
  expect(provider.state.callCount).toBe(3);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(runtime.stats().active).toBe(0);
});

test("the default prompt ceilings are set high", () => {
  expect(inferenceLimits).toEqual({
    timeoutMs: 1800000,
    maxTurns: 10000,
    maxToolCalls: 100000,
    maxCorrections: 2,
    maxOutputBytes: 16777216,
  });
});

test("under the default limits a tool result over 256 KiB is not a limit, and maxOutputBytes goes up to 2147483647", async () => {
  const { runtime, provider } = await setup();
  const output = "x".repeat(270000);
  for (const options of [{}, { maxOutputBytes: 2147483647 }]) {
    provider.setResponses([message(call("lookup", {})), message("ok")]);
    await expect(
      runtime.run({ ...config, prompt: "go", tools: [tool(() => output)], ...options }),
    ).resolves.toMatchObject({
      text: "ok",
    });
  }
});

test("charges validation feedback before the next model request", async () => {
  const { runtime, provider } = await setup();
  const invalid = message(call("lookup", { count: "oops" }));
  const final = message("ok");
  const maxOutputBytes = Buffer.byteLength(JSON.stringify(invalid.content));
  const lookup = { ...tool(() => null), inputSchema: { type: "object", properties: { count: { type: "integer" } } } };
  provider.setResponses([invalid, final]);
  await expect(runtime.run({ ...config, prompt: "go", tools: [lookup], maxOutputBytes })).rejects.toMatchObject({
    code: codes.limit,
  });
  expect(provider.state.callCount).toBe(1);
});

test("counts a successful tool response exactly once", async () => {
  const { runtime, provider } = await setup();
  const request = message(call("lookup", {}));
  const final = message("ok");
  const output = "result";
  const maxOutputBytes = Buffer.byteLength(
    JSON.stringify(request.content) + JSON.stringify(output) + JSON.stringify(final.content),
  );
  provider.setResponses([request, final]);
  await expect(
    runtime.run({ ...config, prompt: "go", tools: [tool(() => output)], maxOutputBytes }),
  ).resolves.toMatchObject({
    type: "text",
    text: "ok",
  });
});

test("invalid local requests fail before inference and release capacity", async () => {
  const { runtime, provider } = await setup({ maxSessions: 1 });
  const lookup = tool(() => null);
  for (const options of [
    { prompt: "" },
    { instructions: "a".repeat(32769) },
    { tools: Array.from({ length: 65 }, (_, i) => ({ ...lookup, name: "tool" + String(i) })) },
    { tools: [{ ...lookup, description: "d".repeat(4097) }] },
    { maxOutputBytes: 2147483648 },
    { timeoutMs: -1 },
  ]) {
    await expect(runtime.run({ ...config, prompt: "go", ...options })).rejects.toMatchObject({ code: codes.invalid });
  }
  expect(provider.state.callCount).toBe(0);
  expect(runtime.stats().active).toBe(0);
});
