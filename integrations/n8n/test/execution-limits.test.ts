import { expect, test, vi } from "vitest";

import { endpoint, execution } from "./execution-fixture.js";

test("a pre-cancelled execution never resolves credentials or evaluates prompts", async () => {
  const { controller, context, run } = execution(0, [{}]);
  controller.abort();
  await expect(run()).rejects.toThrow("canceled");
  expect(context.getCredentials).not.toHaveBeenCalled();
  expect(context.getNodeParameter).not.toHaveBeenCalled();
});

test("cancellation ends an active prompt and the batch even in continue mode", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const server = await endpoint(({ signal }) => {
    started.resolve(signal);
    return new Promise((_, reject) => {
      signal.addEventListener(
        "abort",
        () => {
          reject(new Error("cancelled"));
        },
        { once: true },
      );
    });
  });
  const { controller, context, run } = execution(server.port, [{}, {}], { prompt: "wait" });
  context.continueOnFail = () => true;
  const job = run();
  const signal = await started.promise;
  controller.abort();
  await expect(job).rejects.toMatchObject({ message: "Quasit execution canceled.", context: { itemIndex: 0 } });
  await vi.waitFor(() => {
    expect(server.stats()).toMatchObject({ active: 0, cancelled: 1, opened: 1 });
  });
  expect(signal.aborted).toBe(true);
  expect(server.dispose).toHaveBeenCalledOnce();
  expect(context.getCredentials).toHaveBeenCalledOnce();
});

test("cancellation while a session opens does not wait for setup or start a prompt", async () => {
  const prompt = vi.fn(() => Promise.resolve({ type: "text" as const, text: "unexpected" }));
  const server = await endpoint(prompt);
  const opening = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  server.open.mockImplementationOnce(async () => {
    opening.resolve(undefined);
    await release.promise;
    return { prompt, dispose: server.dispose };
  });
  const { controller, run } = execution(server.port, [{}], { prompt: "wait" });
  const job = run();
  try {
    await opening.promise;
    controller.abort();
    await expect(job).rejects.toThrow("canceled");
  } finally {
    release.resolve(undefined);
  }
  await vi.waitFor(() => {
    expect(server.stats().active).toBe(0);
  });
  expect(prompt).not.toHaveBeenCalled();
});

test("checks each item's timeout against the advertised ceiling before creating its session", async () => {
  const server = await endpoint(({ prompt }) => Promise.resolve({ type: "text", text: prompt }), 60000);
  const { context, run } = execution(server.port, [{ seconds: 120 }, { seconds: "60" }], {
    prompt: "defined",
    options: { timeoutSeconds: "={{ $json.seconds }}" },
  });
  context.continueOnFail = () => true;
  context.getExecutionCancelSignal = () => undefined;
  await expect(run()).resolves.toEqual([
    [
      { json: { error: "Timeout exceeds the worker limit of 60 seconds." }, pairedItem: { item: 0 } },
      { json: { output: "defined" }, pairedItem: { item: 1 } },
    ],
  ]);
  expect(server.open).toHaveBeenCalledOnce();
  expect(server.open.mock.calls[0]?.[1].timeoutMs).toBe(60000);
});

test("the worker enforces the configured deadline and releases the session", async () => {
  const server = await endpoint(
    ({ signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            reject(new Error("expired"));
          },
          { once: true },
        );
      }),
  );
  const { run } = execution(server.port, [{}], { prompt: "wait", options: { timeoutSeconds: 1 } });
  await expect(run()).rejects.toThrow(/^Quasit request timed out\.$/);
  expect(server.stats()).toMatchObject({ active: 0, timeouts: 1, closed: 1 });
});

test("a disconnect before tool invocation reports only the uncertain job outcome", async () => {
  const started = Promise.withResolvers<undefined>();
  const server = await endpoint(({ signal }) => {
    started.resolve(undefined);
    return new Promise((_, reject) => {
      signal.addEventListener(
        "abort",
        () => {
          reject(new Error("disconnected"));
        },
        { once: true },
      );
    });
  });
  const { run, context } = execution(server.port, [{}], { prompt: "wait" });
  context.continueOnFail = () => true;
  const job = run();
  await started.promise;
  await server.close();
  const [items] = await job;
  expect(items?.[0]?.json.error).toBe("Quasit connection lost. The job may have completed.");
});
