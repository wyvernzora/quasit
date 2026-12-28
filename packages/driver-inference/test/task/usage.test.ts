import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call, getCurrentTools } from "@earendil-works/pi-ai";

import { type DriverEvent, codes, QuasitError, createEngine, inMemoryCatalog, inMemoryRunStore } from "@quasit/core";

import { createBudget } from "../../src/turn/budget.js";
import { defaults } from "../../src/driver/limits.js";
import { providerAttempt } from "../../src/provider/attempt.js";
import { SUBMIT } from "../../src/index.js";
import { setup } from "../support/fixture.js";
import { answer, classifier, engineFor, meter, read, reader, submit, query, withLookup } from "../support/engine.js";
import { scriptUsage } from "../support/script-usage.js";

const totals = {
  input: 7,
  cacheRead: 4,
  cacheWrite: 3,
  cacheWrite1h: 1,
  output: 5,
  reasoning: 2,
  imageOutput: 1,
  totalTokens: 19,
};
const transient = () => message("partial", { stopReason: "error", errorMessage: "503 Service Unavailable" });

test("reserve before each retry and correction and forward categorized increments even on final failure", async () => {
  const { provider, runtime, pi } = await setup();
  const reservations: number[] = [];
  const engine = engineFor(meter(runtime, () => reservations.push(provider.state.callCount)));
  scriptUsage(pi, { output: 4 }, totals, { cacheRead: 0 }, { input: 1, totalTokens: 2 });
  provider.setResponses([
    transient(),
    message(call(SUBMIT, { category: "invalid" })),
    submit(),
    message("failed", { stopReason: "error", errorMessage: "bad request" }),
  ]);
  const events: DriverEvent[] = [];
  const onEvent = (event: DriverEvent) => events.push(event);
  await expect(engine.invoke("classify", query, { onEvent })).resolves.toMatchObject({ output: answer });
  await expect(engine.invoke("classify", query, { onEvent })).rejects.toMatchObject({ code: codes.provider });
  expect(reservations).toEqual([0, 1, 2, 3]);
  expect(events.filter(event => event.type === "usage").map(event => event.usage)).toStrictEqual([
    { output: 4, complete: false },
    { ...totals, complete: true },
    { cacheRead: 0, complete: false },
    { input: 1, totalTokens: 2, complete: false },
  ]);
  expect(events.filter(event => event.type === "retry").map(event => event.reason)).toEqual(["provider", "validation"]);
  expect(runtime.stats()).toMatchObject({ active: 0, closed: 2 });
});

test("history folds the inference adapter's attempt deltas once across a rejected submission", async () => {
  const { provider, runtime, pi } = await setup();
  const store = inMemoryRunStore();
  const engine = createEngine({
    tasks: inMemoryCatalog([classifier]),
    drivers: { inference: runtime },
    history: { store, capture: () => true },
  });
  scriptUsage(pi, { output: 4 }, totals);
  provider.setResponses([message(call(SUBMIT, { category: "invalid" })), submit()]);
  try {
    const { runId, output } = await engine.invoke("classify", query);
    expect(output).toEqual(answer);
    const trace = await store.read(runId);
    expect(trace?.events).toMatchObject([
      { type: "started", name: "classify" },
      { type: "retry", reason: "validation" },
      { type: "finished", output: { value: answer }, usage: { ...totals, output: 9, complete: false } },
      { type: "ended", status: "succeeded" },
    ]);
    expect(JSON.stringify(trace)).not.toContain("invalid");
    expect(provider.state.callCount).toBe(2);
  } finally {
    await engine.close();
  }
});

test("compaction reserves every summary attempt, hides summary text and restores the task tools", async () => {
  const { provider, runtime, pi } = await setup({}, 48000);
  const reservations: number[] = [];
  const inference = meter(runtime, () => reservations.push(provider.state.callCount));
  const engine = engineFor(
    inference,
    [withLookup],
    [{ contract: reader, execute: () => Promise.resolve({ data: "x".repeat(160000) }) }],
  );
  const tools: string[][] = [];
  const retryLimits: (number | undefined)[] = [];
  let history = "";
  scriptUsage(pi, totals, { input: 12, output: 2 }, totals, totals);
  provider.setResponses([
    read(),
    transient(),
    (ctx, options) => {
      retryLimits.push(options?.maxRetries);
      tools.push(getCurrentTools(ctx.messages).map(tool => tool.name));
      return message("summary-marker");
    },
    (ctx, options) => {
      retryLimits.push(options?.maxRetries);
      tools.push(getCurrentTools(ctx.messages).map(tool => tool.name));
      history = JSON.stringify(ctx.messages);
      return submit();
    },
  ]);
  const events: DriverEvent[] = [];
  await expect(engine.invoke("classify", query, { onEvent: event => events.push(event) })).resolves.toMatchObject({
    output: answer,
  });
  expect(reservations).toEqual([0, 1, 2, 3]);
  expect(tools).toEqual([[], ["lookup", SUBMIT]]);
  expect(retryLimits).toEqual([0, 0]);
  expect(history).toContain("summary-marker");
  expect(JSON.stringify(events)).not.toContain("summary-marker");
  expect(events.filter(event => event.type === "retry").map(event => event.reason)).toEqual(["compaction", "provider"]);
  const full = { ...totals, complete: true };
  expect(events.filter(event => event.type === "usage").map(event => event.usage)).toStrictEqual([
    full,
    { input: 12, output: 2, complete: false },
    full,
    full,
  ]);
});

test("a refused reservation starts no request and produces no synthetic usage", async () => {
  const { provider, runtime } = await setup();
  const engine = engineFor(
    meter(runtime, () => {
      throw new QuasitError(codes.limit, "budget exhausted");
    }),
  );
  const events: DriverEvent[] = [];
  provider.setResponses([submit()]);
  await expect(engine.invoke("classify", query, { onEvent: event => events.push(event) })).rejects.toMatchObject({
    code: codes.limit,
  });
  expect(provider.state.callCount).toBe(0);
  expect(events.filter(event => event.type === "usage")).toHaveLength(0);
  expect(runtime.stats()).toMatchObject({ active: 0, closed: 1 });
});

test("an unreported attempt stays incomplete when the retry reports full usage", async () => {
  const { provider, runtime, pi } = await setup();
  const engine = engineFor(runtime);
  scriptUsage(pi, {}, totals);
  provider.setResponses([transient(), submit()]);
  const events: DriverEvent[] = [];
  await expect(engine.invoke("classify", query, { onEvent: event => events.push(event) })).resolves.toMatchObject({
    output: answer,
  });
  expect(events.filter(event => event.type === "usage").map(event => event.usage)).toStrictEqual([
    { complete: false },
    { ...totals, complete: true },
  ]);
});

test("streamed narration counts once toward the runtime output limit", async () => {
  const { provider, runtime } = await setup({ limits: { maxOutputBytes: 1400 } });
  provider.setResponses([message("x".repeat(1024)), submit()]);
  await expect(engineFor(runtime).invoke("classify", query)).resolves.toMatchObject({ output: answer });
});

test("cancellation before dispatch preserves the abort reason and spends no reservation", () => {
  const reason = new QuasitError(codes.cancelled, "Cancelled before dispatch");
  const invocation = { signal: AbortSignal.abort(reason), reserveModelRequest: vi.fn(), emit: vi.fn() };
  const attempt = providerAttempt(invocation, createBudget(defaults, vi.fn(), vi.fn()));
  expect(() => {
    attempt.reserve();
  }).toThrow(reason);
  attempt.report();
  expect(invocation.reserveModelRequest).not.toHaveBeenCalled();
  expect(invocation.emit).not.toHaveBeenCalled();
});
