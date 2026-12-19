import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { codes, SUBMIT, type Update } from "@quasit/protocol";

import { config, outputSchema, setup, tool } from "./fixture.js";
import { scriptUsage } from "./script-usage.js";

const submit = () => message(call(SUBMIT, { count: 1 }));
const longPrompt = { prompt: "data".repeat(47000), outputSchema };

test.each([
  [{ maxCorrections: 0 }, message("no submission"), codes.structured],
  [{ maxToolCalls: 1 }, message([call(SUBMIT, {}), call(SUBMIT, {})]), codes.limit],
  [{ maxOutputBytes: 300 }, message("x".repeat(400)), codes.limit],
] as const)("exhausting %j stops before post-turn compaction", async (limits, response, code) => {
  const { client, provider } = await setup({}, 48000);
  const session = await client.createSession({ ...config, ...limits });
  provider.setResponses([submit(), response, message("unexpected summary")]);
  await session.prompt({ prompt: "first", outputSchema });
  await expect(session.prompt(longPrompt)).rejects.toMatchObject({ code });
  expect(provider.state.callCount).toBe(2);
});

test("reports compaction usage once to the client and worker", async () => {
  const { client, server, provider } = await setup({}, 48000);
  const session = await client.createSession(config);
  const usage: Extract<Update, { type: "usage" }>[] = [];
  const onUpdate = (event: Update) => {
    if (event.type === "usage") usage.push(event);
  };
  provider.setResponses([submit(), submit(), message("summary"), message("finished")]);
  await session.prompt({ prompt: "first", outputSchema, onUpdate });
  await session.prompt({ ...longPrompt, onUpdate });
  await session.prompt({ prompt: "finish", onUpdate });
  expect(provider.state.callCount).toBe(4);
  expect(usage).toHaveLength(4);
  expect(usage[2]?.input).toBeGreaterThan(0);
  expect(server.stats()).toMatchObject({
    inputTokens: usage.reduce((n, u) => n + u.input, 0),
    outputTokens: usage.reduce((n, u) => n + u.output, 0),
  });
  await session.close();
});

test("charges every summary attempt and reports provider retries without counting the final summary twice", async () => {
  const { client, server, provider, pi } = await setup({}, 48000);
  // Keep the first two estimates so Pi triggers preflight compaction on the third prompt.
  scriptUsage(
    pi,
    undefined,
    undefined,
    { input: 20, output: 3, cacheRead: 4, cacheWrite: 0, totalTokens: 27 },
    { input: 21, output: 8, cacheRead: 4, cacheWrite: 1, totalTokens: 34 },
    { input: 10, output: 2, cacheRead: 1, cacheWrite: 0, totalTokens: 13 },
  );
  const session = await client.createSession(config);
  const usage: Extract<Update, { type: "usage" }>[] = [];
  const onUpdate = (event: Update) => {
    if (event.type === "usage") usage.push(event);
  };
  provider.setResponses([
    submit(),
    submit(),
    message("stream broke", { stopReason: "error", errorMessage: "503 Service Unavailable" }),
    message("summary"),
    message("done"),
  ]);
  await session.prompt({ prompt: "first", outputSchema });
  await session.prompt(longPrompt);
  const before = server.stats();
  await expect(session.prompt({ prompt: "finish", onUpdate })).resolves.toStrictEqual({
    type: "text",
    text: "done",
    usage: { input: 51, output: 13, cacheRead: 9, cacheWrite: 1, totalTokens: 74, complete: true },
  });
  expect(provider.state.callCount).toBe(5);
  expect(usage).toHaveLength(3);
  expect(usage[0]?.output).toBeGreaterThan(0);
  expect(server.stats()).toMatchObject({
    retries: { provider: 1, compaction: 1 },
    inputTokens: before.inputTokens + usage.reduce((n, u) => n + u.input, 0),
    outputTokens: before.outputTokens + usage.reduce((n, u) => n + u.output, 0),
  });
  await session.close();
});

test("an oversized summary stops before the next inference request", async () => {
  const { client, provider } = await setup({}, 48000);
  const session = await client.createSession({ ...config, maxOutputBytes: 512 });
  provider.setResponses([submit(), submit(), message("s".repeat(2000)), message("unexpected")]);
  await session.prompt({ prompt: "first", outputSchema });
  await session.prompt(longPrompt);
  await expect(session.prompt({ prompt: "finish" })).rejects.toMatchObject({ code: codes.limit });
  expect(provider.state.callCount).toBe(3);
});

test("the last allowed turn can execute a tool but cannot start a paid summary", async () => {
  const { client, provider } = await setup({}, 48000);
  const execute = vi.fn(() => 1);
  const session = await client.createSession({ ...config, tools: [tool(execute)], maxTurns: 1 });
  provider.setResponses([message("ready"), message(call("lookup", {})), message("unexpected summary")]);
  await session.prompt({ prompt: "first" });
  await expect(session.prompt({ prompt: longPrompt.prompt })).rejects.toMatchObject({ code: codes.limit });
  expect(execute).toHaveBeenCalledOnce();
  expect(provider.state.callCount).toBe(2);
});

test("a truncated summary still reports its usage without publishing the summary text", async () => {
  const { client, provider } = await setup({}, 48000);
  const session = await client.createSession(config);
  const updates: Update[] = [];
  provider.setResponses([submit(), submit(), message("partial summary", { stopReason: "length" }), message("done")]);
  await session.prompt({ prompt: "first", outputSchema });
  await session.prompt(longPrompt);
  await expect(session.prompt({ prompt: "finish", onUpdate: event => updates.push(event) })).resolves.toMatchObject({
    text: "done",
  });
  expect(updates.filter(event => event.type === "usage")).toHaveLength(2);
  expect(JSON.stringify(updates)).not.toContain("partial summary");
  await session.close();
});
