import { expect, test, vi } from "vitest";

import { endpoint, execution } from "./execution-fixture.js";
import { dataTable } from "./tool-fixture.js";

test("overlapping executions retain their item and receiver after another run closes and a new one starts", async () => {
  const entered = Promise.withResolvers<undefined>();
  const resume = Promise.withResolvers<undefined>();
  const server = await endpoint(
    async ({ call, prompt }) => {
      const first = await call("Data_Table", { id: 1 });
      const second = await call("Data_Table", { id: 2 });
      return { type: "text", text: JSON.stringify([prompt, first, second]) };
    },
    120000,
    2,
  );
  function workflow(...names: string[]) {
    const { run, context } = execution(
      server.port,
      names.map(name => ({ name })),
    );
    context.getInputConnectionData.mockImplementation((_, index) => {
      const binding = String(context.getNodeParameter("prompt", index));
      return Promise.resolve({
        ...dataTable(binding),
        async invoke({ id }: { id: number }) {
          if (this.description === "Write B" && id === 1) {
            entered.resolve(undefined);
            await resume.promise;
          }
          return [this.description, id];
        },
      });
    });
    return run();
  }
  function expected(...names: string[]) {
    return [
      names.map((name, item) => {
        const binding = "Write " + name;
        return { json: { output: JSON.stringify([binding, [binding, 1], [binding, 2]]) }, pairedItem: { item } };
      }),
    ];
  }
  const b = workflow("B", "B2");
  try {
    await entered.promise;
    await expect(workflow("A")).resolves.toEqual(expected("A"));
    expect(server.stats()).toMatchObject({ active: 1, closed: 1 });
    await expect(workflow("C")).resolves.toEqual(expected("C"));
  } finally {
    resume.resolve(undefined);
  }
  await expect(b).resolves.toEqual(expected("B", "B2"));
  expect(server.stats()).toMatchObject({ active: 0, closed: 4 });
});

test.each(["cancel", "timeout", "disconnect"])(
  "%s during a write propagates cancellation and does not replay a late callback",
  async reason => {
    const entered = Promise.withResolvers<AbortSignal>();
    const release = Promise.withResolvers<string>();
    const replies: unknown[] = [];
    const server = await endpoint(async ({ call }) => {
      replies.push(await call("Data_Table", { id: 9 }));
      return { type: "text", text: "unexpected" };
    });
    const { run, context, controller } = execution(
      server.port,
      reason === "cancel" ? [{ name: "one" }, { name: "two" }] : [{ name: "one" }],
      { options: { timeoutSeconds: reason === "timeout" ? 1 : 120 } },
    );
    context.continueOnFail = () => true;
    const writes: number[] = [];
    const invoke = vi.fn(({ id }: { id: number }, { signal }: { signal: AbortSignal }) => {
      writes.push(id);
      entered.resolve(signal);
      return release.promise;
    });
    context.getInputConnectionData.mockResolvedValue({ ...dataTable("upsert"), invoke });
    const job = run();
    try {
      const signal = await entered.promise;
      expect(signal.aborted).toBe(false);
      if (reason === "cancel") {
        controller.abort();
        await expect(job).rejects.toThrow("canceled");
      } else {
        if (reason === "disconnect") await server.close();
        const [items] = await job;
        expect(items?.[0]?.json.error).toMatch(
          reason === "disconnect"
            ? /connection lost.*tool action may have completed.*Check before retrying/
            : /timed out.*tool actions may have completed/,
        );
      }
      expect(signal.aborted).toBe(true);
    } finally {
      release.resolve("too late");
    }
    await vi.waitFor(() => {
      expect(server.stats()).toMatchObject({ active: 0, opened: 1, closed: 1 });
    });
    expect(context.getInputConnectionData).toHaveBeenCalledOnce();
    expect(context.getCredentials).toHaveBeenCalledOnce();
    expect(writes).toEqual([9]);
    expect(replies).toEqual([]);
  },
);

test("canceling while n8n supplies tools stops the batch without waiting for the provider", async () => {
  const entered = Promise.withResolvers<undefined>();
  const pending = Promise.withResolvers<unknown>();
  const server = await endpoint(() => Promise.reject(new Error("unexpected")));
  const { run, context, controller } = execution(server.port, [{ name: "one" }, { name: "two" }]);
  context.getInputConnectionData.mockImplementation(() => {
    entered.resolve(undefined);
    return pending.promise;
  });
  const job = run();
  try {
    await entered.promise;
    controller.abort();
    await expect(job).rejects.toThrow("canceled");
  } finally {
    pending.resolve([]);
  }
  expect(context.getInputConnectionData).toHaveBeenCalledOnce();
  expect(server.open).not.toHaveBeenCalled();
});
