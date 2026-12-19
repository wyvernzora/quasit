import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { type Tool } from "@quasit/client";
import { codes } from "@quasit/protocol";

import { config, outputSchema, tool, setup } from "./fixture.js";

test("overlapping callbacks stay with B after A closes and C opens", async () => {
  const { client, provider } = await setup();
  const entered = Promise.withResolvers<boolean>();
  const release = Promise.withResolvers<string>();
  const replies: string[] = [];
  const next = () => message(call("lookup", {}));
  const answer = () => message("ok");
  const a = await client.createSession({ ...config, tools: [tool(() => "A")] });
  const b = await client.createSession({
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
  await client.run({ ...config, tools: [tool(() => "C")], prompt: "C" });
  release.resolve("B");
  await pending;
  await b.close();
  expect(replies).toHaveLength(3);
  for (const [index, id] of ["A", "C", "B"].entries())
    expect(replies[index]).toContain(JSON.stringify(JSON.stringify(id)));
});

test("invalid client arguments cannot cause effects, and a failed callback stops sibling actions", async () => {
  const { client, provider, server } = await setup();
  const execute = vi.fn<Tool["execute"]>(() => {
    throw new Error("sensitive client detail");
  });
  provider.setResponses([
    message(call("lookup", { count: "1" })),
    message([call("lookup", { count: 1 }), call("lookup", { count: 2 })]),
    message("unexpected retry"),
  ]);
  await expect(
    client.run({
      ...config,
      prompt: "go",
      tools: [{ ...tool(execute), inputSchema: outputSchema }],
    }),
  ).rejects.toMatchObject({
    code: codes.tool,
    message: "Tool failed. Its outcome may be unknown.",
  });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0]?.[0]).toEqual({ count: 1 });
  expect(provider.state.callCount).toBe(2);
  expect(server.stats().active).toBe(0);
});

test("a throwing progress listener cannot disconnect another session", async () => {
  const { client, provider } = await setup();
  const other = await client.createSession(config);
  provider.setResponses([message("first"), message("second")]);
  await expect(
    client.run({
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
  const { client, provider } = await setup();
  const first = vi.fn(() => "A");
  const second = vi.fn(() => "B");
  const original = tool(first);
  const tools = [original];
  const openingA = client.createSession({ ...config, tools });
  original.execute = second;
  tools[0] = tool(second);
  const openingB = client.createSession({ ...config, tools });
  const [a, b] = await Promise.all([openingA, openingB]);
  provider.setResponses([message(call("lookup", {})), message("A"), message(call("lookup", {})), message("B")]);
  await a.prompt({ prompt: "A" });
  expect(first).toHaveBeenCalledOnce();
  expect(second).not.toHaveBeenCalled();
  await b.prompt({ prompt: "B" });
  expect(second).toHaveBeenCalledOnce();
  await Promise.all([a.close(), b.close()]);
});

test("a final progress listener failure releases the explicit session on the worker", async () => {
  const { client, provider, server } = await setup();
  const session = await client.createSession(config);
  provider.setResponses([message("done")]);
  await expect(
    session.prompt({
      prompt: "go",
      onUpdate(event) {
        if (event.type === "usage") throw new Error("failed final listener");
      },
    }),
  ).rejects.toMatchObject({ code: codes.internal });
  expect(server.stats().active).toBe(0);
  await expect(session.prompt({ prompt: "again" })).rejects.toMatchObject({ code: codes.closed });
  expect(provider.state.callCount).toBe(1);
});
