import { expect, test, vi } from "vitest";
import { getCurrentTools } from "@earendil-works/pi-ai";

import type { RuntimeEvent } from "@quasit/core";

import { codes, SUBMIT } from "../src/index.js";

import { setup } from "./fixture.js";
import { answer, classifier, engineFor, read, reader, submit, query, withLookup } from "./inference-fixture.js";

const child = { ...classifier, manifest: { ...classifier.manifest, ...reader, output: classifier.manifest.output } };

test("a nested inference call gets its own grant set and reports its usage only once", async () => {
  const { provider, runtime } = await setup({ maxSessions: 2 });
  const engine = engineFor(runtime, [withLookup, child]);
  const events: RuntimeEvent[] = [];
  let tools: string[] = [];
  provider.setResponses([
    read(),
    ctx => {
      tools = getCurrentTools(ctx.messages).map(tool => tool.name);
      return submit();
    },
    submit(),
  ]);
  await expect(engine.invoke("classify", query, { onEvent: event => events.push(event) })).resolves.toMatchObject({
    output: answer,
  });
  expect(tools).toEqual([SUBMIT]);
  expect(events.filter(event => event.type === "usage")).toHaveLength(3);
  expect(runtime.stats()).toMatchObject({ active: 0, opened: 2, closed: 2 });
});

test("a nested inference call at capacity returns busy without waiting or retrying", async () => {
  const { provider, runtime } = await setup({ maxSessions: 1 });
  const engine = engineFor(runtime, [withLookup, child]);
  provider.setResponses([read(), submit()]);
  await expect(engine.invoke("classify", query)).rejects.toMatchObject({ code: codes.busy });
  expect(provider.state.callCount).toBe(1);
  expect(runtime.stats()).toMatchObject({ active: 0, capacityRejections: 1, closed: 1 });
  await expect(engine.invoke("classify", query)).resolves.toMatchObject({ output: answer });
});

test("cancellation aborts nested inference and holds capacity until Pi discards a late submission", async () => {
  const { provider, runtime } = await setup({ maxSessions: 2 });
  const engine = engineFor(runtime, [withLookup, child]);
  const entered = Promise.withResolvers<AbortSignal>();
  const resume = Promise.withResolvers<undefined>();
  const controller = new AbortController();
  provider.setResponses([
    read(),
    async (_, options) => {
      if (options?.signal) entered.resolve(options.signal);
      await resume.promise;
      return submit();
    },
    submit(),
  ]);
  const pending = engine.invoke("classify", query, { signal: controller.signal });
  const rejected = expect(pending).rejects.toMatchObject({ code: codes.cancelled });
  const signal = await entered.promise;
  try {
    controller.abort();
    await vi.waitFor(() => {
      expect(signal.aborted).toBe(true);
    });
    expect(runtime.stats().active).toBeGreaterThan(0);
  } finally {
    resume.resolve(undefined);
  }
  await rejected;
  await vi.waitFor(() => {
    expect(runtime.stats()).toMatchObject({ active: 0, closed: 2 });
  });
  expect(provider.state.callCount).toBe(2);
  await expect(engine.invoke("classify", query)).resolves.toMatchObject({ output: answer });
});

test("cancelling on attempt usage prevents dispatch of the requested action", async () => {
  const { provider, runtime } = await setup();
  const execute = vi.fn(() => Promise.resolve({}));
  const engine = engineFor(runtime, [withLookup], [{ contract: reader, execute }]);
  const controller = new AbortController();
  provider.setResponses([read(), submit()]);
  const pending = engine.invoke("classify", query, {
    signal: controller.signal,
    onEvent(event) {
      if (event.type === "usage") controller.abort();
    },
  });
  await expect(pending).rejects.toMatchObject({ code: codes.cancelled });
  await engine.close();
  expect(execute).not.toHaveBeenCalled();
  expect(provider.state.callCount).toBe(1);
  expect(runtime.stats()).toMatchObject({ active: 0, closed: 1 });
});
