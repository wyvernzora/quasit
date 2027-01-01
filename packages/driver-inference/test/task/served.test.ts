import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { createEngine, inMemoryCatalog, inMemoryRunStore } from "@quasit/core";

import { SUBMIT } from "../../src/index.js";
import { answer, classifier, query, submit } from "../support/classifier.js";
import { setup } from "../support/fixture.js";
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

test("history folds the inference adapter's attempt deltas once across a rejected submission", async () => {
  const { provider, runtime, pi } = await setup();
  const store = inMemoryRunStore();
  const engine = createEngine({
    tasks: inMemoryCatalog([classifier]),
    drivers: { inference: runtime },
    history: { store, capture: () => true },
  });
  const open = vi.spyOn(runtime, "open");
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
    // The served engine waits for no report.
    expect(open.mock.calls[0]?.[2]).not.toHaveProperty("drained");
  } finally {
    await engine.close();
  }
});
