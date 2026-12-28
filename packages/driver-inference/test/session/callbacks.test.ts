import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { codes } from "@quasit/core";

import type { Tool } from "../../src/driver/contract.js";
import { config, outputSchema, tool, setup } from "../support/fixture.js";

test("overlapping callbacks stay with B after A closes and C opens", async () => {
  const { runtime, provider } = await setup();
  const entered = Promise.withResolvers<boolean>();
  const release = Promise.withResolvers<string>();
  const replies: string[] = [];
  const next = () => message(call("lookup", {}));
  const answer = () => message("ok");
  const a = await runtime.createSession({ ...config, tools: [tool(() => "A")] });
  const b = await runtime.createSession({
    ...config,
    tools: [
      tool(() => {
        entered.resolve(true);
        return release.promise;
      }),
    ],
  });
  provider.setResponses([
    next(),
    next(),
    ctx => {
      replies.push(JSON.stringify(ctx.messages.at(-1)));
      return answer();
    },
    next(),
    ctx => {
      replies.push(JSON.stringify(ctx.messages.at(-1)));
      return answer();
    },
    ctx => {
      replies.push(JSON.stringify(ctx.messages.at(-1)));
      return answer();
    },
  ]);
  const pending = b.prompt({ prompt: "B" });
  await entered.promise;
  await expect(b.prompt({ prompt: "overlap" })).rejects.toMatchObject({ code: codes.busy });
  await a.prompt({ prompt: "A" });
  await a.close();
  await runtime.run({ ...config, tools: [tool(() => "C")], prompt: "C" });
  release.resolve("B");
  await pending;
  await b.close();
  expect(replies).toHaveLength(3);
  for (const [index, id] of ["A", "C", "B"].entries()) {
    expect(replies[index]).toContain(JSON.stringify(JSON.stringify(id)));
  }
});

test("invalid tool arguments cannot cause effects, and a failed callback goes back to the model without its message", async () => {
  const { runtime, provider } = await setup();
  const execute = vi.fn<Tool["execute"]>(() => {
    throw new Error("sensitive client detail");
  });
  let replies = "";
  provider.setResponses([
    message(call("lookup", { count: "1" })),
    message([call("lookup", { count: 1 }), call("lookup", { count: 2 })]),
    ctx => {
      replies = JSON.stringify(ctx.messages.slice(-2));
      return message("done");
    },
  ]);
  await expect(
    runtime.run({
      ...config,
      prompt: "go",
      tools: [{ ...tool(execute), inputSchema: outputSchema }],
    }),
  ).resolves.toMatchObject({ type: "text", text: "done" });
  expect(execute.mock.calls.map(([args]) => args)).toEqual([{ count: 1 }, { count: 2 }]);
  expect(replies.split("Tool failed (tool). Its outcome may be unknown.")).toHaveLength(3);
  expect(replies).not.toContain("sensitive");
  expect(provider.state.callCount).toBe(3);
  expect(runtime.stats().active).toBe(0);
});

test("a throwing progress listener cannot interrupt another session", async () => {
  const { runtime, provider } = await setup();
  const other = await runtime.createSession(config);
  provider.setResponses([message("first"), message("second")]);
  await expect(
    runtime.run({
      ...config,
      prompt: "first",
      onUpdate: () => {
        throw new Error("private listener detail");
      },
    }),
  ).rejects.toMatchObject({ code: codes.internal });
  await expect(other.prompt({ prompt: "second" })).resolves.toMatchObject({
    type: "text",
    text: "second",
  });
  await other.close();
});

test("overlapping opens snapshot tool executors before a caller reuses the list", async () => {
  const { runtime, provider } = await setup();
  const first = vi.fn(() => "A");
  const second = vi.fn(() => "B");
  const original = tool(first);
  const tools = [original];
  const openingA = runtime.createSession({ ...config, tools });
  original.execute = second;
  tools[0] = tool(second);
  const openingB = runtime.createSession({ ...config, tools });
  const [a, b] = await Promise.all([openingA, openingB]);
  provider.setResponses([message(call("lookup", {})), message("A"), message(call("lookup", {})), message("B")]);
  await a.prompt({ prompt: "A" });
  expect(first).toHaveBeenCalledOnce();
  expect(second).not.toHaveBeenCalled();
  await b.prompt({ prompt: "B" });
  expect(second).toHaveBeenCalledOnce();
  await Promise.all([a.close(), b.close()]);
});

test("a final progress listener failure releases the explicit session in the runtime", async () => {
  const { runtime, provider } = await setup();
  const session = await runtime.createSession(config);
  provider.setResponses([message("done")]);
  await expect(
    session.prompt({
      prompt: "go",
      onUpdate(event) {
        if (event.type === "usage") {
          throw new Error("failed final listener");
        }
      },
    }),
  ).rejects.toMatchObject({ code: codes.internal });
  await session.close();
  expect(runtime.stats().active).toBe(0);
  await expect(session.prompt({ prompt: "again" })).rejects.toMatchObject({ code: codes.closed });
  expect(provider.state.callCount).toBe(1);
});

test.each([true, false])("the host revokes tool signals when a turn ends (success %s)", async success => {
  const { runtime, provider } = await setup();
  const signals: AbortSignal[] = [];
  const lookup = tool((_, { signal }) => {
    signals.push(signal);
    if (!success) {
      throw new Error("failed");
    }
    return 1;
  });
  provider.setResponses([message(call("lookup", {})), message("done")]);
  await expect(runtime.run({ ...config, prompt: "go", tools: [lookup] })).resolves.toMatchObject({ text: "done" });
  expect(signals.map(s => s.aborted)).toEqual([true]);
});

test("a missing tool result goes back to the model as a failed call", async () => {
  const { runtime, provider } = await setup();
  let reply = "";
  provider.setResponses([
    message(call("lookup", {})),
    ctx => {
      reply = JSON.stringify(ctx.messages.at(-1));
      return message("done");
    },
  ]);
  // @ts-expect-error JavaScript callbacks can accidentally omit a return value.
  const lookup = tool(() => undefined);
  await expect(runtime.run({ ...config, tools: [lookup], prompt: "go" })).resolves.toMatchObject({ text: "done" });
  expect(reply).toContain("Tool failed (tool). Its outcome may be unknown.");
  expect(provider.state.callCount).toBe(2);
});

test("closing the session during tool cleanup preserves a completed result", async () => {
  const { runtime, provider } = await setup();
  const lookup = tool((_, { signal }) => {
    signal.addEventListener("abort", () => {
      void session.close();
    });
    return "ok";
  });
  const session = await runtime.createSession({ ...config, tools: [lookup] });
  provider.setResponses([message(call("lookup", {})), message("done")]);
  await expect(session.prompt({ prompt: "go" })).resolves.toMatchObject({ text: "done" });
  expect(runtime.stats()).toMatchObject({ completed: 1, closed: 1, active: 0 });
});
