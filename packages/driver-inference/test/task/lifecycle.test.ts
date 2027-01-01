import { setImmediate } from "node:timers/promises";

import { expect, test, vi } from "vitest";
import { getCurrentTools } from "@earendil-works/pi-ai";

import { codes, type DriverEvent, type TaskDriver } from "@quasit/core";

import { SUBMIT } from "../../src/index.js";
import { setup } from "../support/fixture.js";
import { answer, classifier, read, reader, submit, query, withLookup } from "../support/classifier.js";
import { evaluatorFor } from "../support/evaluation.js";

const child = { ...classifier, manifest: { ...classifier.manifest, ...reader, output: classifier.manifest.output } };

test("a nested inference call gets its own grant set and reports its usage only once", async () => {
  const { provider, runtime } = await setup({ maxSessions: 2 });
  const { evaluate } = evaluatorFor(runtime, [withLookup, child]);
  const events: DriverEvent[] = [];
  let tools: string[] = [];
  provider.setResponses([
    read(),
    ctx => {
      tools = getCurrentTools(ctx.messages).map(tool => tool.name);
      return submit();
    },
    submit(),
  ]);
  await expect(evaluate("classify", query, { onEvent: event => events.push(event) })).resolves.toEqual(answer);
  expect(tools).toEqual([SUBMIT]);
  expect(events.filter(event => event.type === "usage")).toHaveLength(3);
  expect(runtime.stats()).toMatchObject({ active: 0, opened: 2, closed: 2 });
});

test("cancellation aborts nested inference and holds capacity until Pi discards a late submission", async () => {
  const { provider, runtime } = await setup({ maxSessions: 2 });
  const { evaluate } = evaluatorFor(runtime, [withLookup, child]);
  const entered = Promise.withResolvers<AbortSignal>();
  const resume = Promise.withResolvers<undefined>();
  const controller = new AbortController();
  provider.setResponses([
    read(),
    async (_, options) => {
      if (options?.signal) {
        entered.resolve(options.signal);
      }
      await resume.promise;
      return submit();
    },
    submit(),
  ]);
  const pending = evaluate("classify", query, { signal: controller.signal });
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
  await expect(evaluate("classify", query)).resolves.toEqual(answer);
});

test("cancelling on attempt usage prevents dispatch of the requested action", async () => {
  const { provider, runtime } = await setup();
  const execute = vi.fn(() => Promise.resolve({}));
  const { start } = evaluatorFor(runtime, [withLookup], [{ contract: reader, execute }]);
  const controller = new AbortController();
  provider.setResponses([read(), submit()]);
  const { result, settled } = start("classify", query, {
    signal: controller.signal,
    onEvent(event) {
      if (event.type === "usage") {
        controller.abort();
      }
    },
  });
  await expect(result).rejects.toMatchObject({ code: codes.cancelled });
  await settled;
  expect(execute).not.toHaveBeenCalled();
  expect(provider.state.callCount).toBe(1);
  expect(runtime.stats()).toMatchObject({ active: 0, closed: 1 });
});

test.each(["resolves", "rejects"])("a session stays open past its run's result until its disposal %s", async how => {
  const { provider, runtime } = await setup({ maxSessions: 1 });
  const disposing = Promise.withResolvers<undefined>();
  const held = Promise.withResolvers<undefined>();
  const driver: TaskDriver = {
    versions: runtime.versions,
    close: () => runtime.close(),
    async open(...opening) {
      const execution = await runtime.open(...opening);
      const dispose = async () => {
        disposing.resolve(undefined);
        try {
          await held.promise;
        } finally {
          await execution.dispose();
        }
      };
      return { run: query => execution.run(query), dispose };
    },
  };
  const onCleanupError = vi.fn();
  const { start } = evaluatorFor(driver, [classifier], [], { onCleanupError });
  provider.setResponses([submit()]);
  const { result, settled } = start("classify", query);
  const ended = vi.fn();
  void settled.then(ended);
  await disposing.promise;
  await expect(result).resolves.toEqual(answer);
  await setImmediate();
  expect(ended).not.toHaveBeenCalled();
  expect(runtime.stats()).toMatchObject({ active: 1, closed: 0 });
  const failure = new Error("The provider still answers");
  if (how === "rejects") {
    held.reject(failure);
  } else {
    held.resolve(undefined);
  }
  await settled;
  await expect(result).resolves.toEqual(answer);
  expect(runtime.stats()).toMatchObject({ active: 0, closed: 1 });
  expect(onCleanupError.mock.calls).toEqual(how === "rejects" ? [[failure]] : []);
});
