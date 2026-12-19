import { expect, test } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { codes, SUBMIT, type Update } from "@quasit/protocol";

import { config, outputSchema, setup } from "./fixture.js";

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
