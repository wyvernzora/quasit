import { expect, test, vi } from "vitest";

import { codes, type RuntimeEvent } from "@quasit/core";

import { SUBMIT } from "../src/index.js";
import { createScriptedRuntime } from "../src/scripted.js";

import { answer, engineFor, lookup, reader, query, withLookup } from "./inference-fixture.js";

test("each concurrent and subsequent task sees its own tool call, validation retry and usage", async () => {
  const steps = [
    { name: lookup.alias, arguments: { count: 1 } },
    { name: SUBMIT, arguments: { category: "invalid" } },
    { name: SUBMIT, arguments: { ...answer } },
  ];
  const runtime = await createScriptedRuntime(steps);
  steps.length = 0;
  const execute = vi.fn(() => Promise.resolve({}));
  const engine = engineFor(runtime, [withLookup], [{ contract: reader, execute }]);

  async function classify() {
    const events: RuntimeEvent[] = [];
    const result = await engine.invoke("classify", query, { onEvent: event => events.push(event) });
    expect(result.output).toEqual(answer);
    expect(events.filter(event => event.type === "retry").map(event => event.reason)).toEqual(["validation"]);
    const attempts = events.filter(event => event.type === "usage");
    expect(attempts).toHaveLength(3);
    for (const { usage } of attempts) {
      expect(usage.complete).toBe(true);
      expect(usage.cacheRead).toBe(0);
      expect(usage.cacheWrite).toBe(0);
      expect(usage.input).toBeGreaterThan(0);
      expect(usage.totalTokens).toBeGreaterThan(0);
    }
  }

  await Promise.all([classify(), classify()]);
  await classify();
  expect(execute).toHaveBeenCalledTimes(3);
  expect(runtime.stats()).toMatchObject({ active: 0, closed: 3 });
});

test("exhaustion ends the session after a rejected submission", async () => {
  const runtime = await createScriptedRuntime([{ name: SUBMIT, arguments: {} }]);
  const engine = engineFor(runtime);
  const events: RuntimeEvent[] = [];
  await expect(engine.invoke("classify", query, { onEvent: event => events.push(event) })).rejects.toMatchObject({
    code: codes.provider,
  });
  expect(events.filter(event => event.type === "usage")).toHaveLength(2);
  expect(runtime.stats()).toMatchObject({ active: 0, closed: 1 });
});

test("reject empty scripts, unnamed calls and malformed arguments before opening a session", async () => {
  for (const steps of [[], [{ name: " ", arguments: {} }], [{ name: SUBMIT, arguments: { count: NaN } }]]) {
    await expect(createScriptedRuntime(steps)).rejects.toMatchObject({ code: codes.invalid });
  }
});
