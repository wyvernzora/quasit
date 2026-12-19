import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import type { Tool } from "@quasit/client";
import { codes, SUBMIT } from "@quasit/protocol";

import { config, setup, tool } from "./fixture.js";

test("invalid identifiers never reach callbacks or complete structured turns", async () => {
  const { client, provider, server } = await setup();
  const execute = vi.fn<Tool["execute"]>(() => "ok");
  const schema = {
    type: "object",
    properties: { id: { type: "string", pattern: "^(?:item|order)-\\d+$" } },
    required: ["id"],
  };
  const valid = { id: "item-001" };
  const feedback: string[] = [];
  provider.setResponses([
    message(call("lookup", { id: "item-" })),
    ctx => {
      feedback.push(JSON.stringify(ctx.messages.at(-1)));
      return message(call("lookup", valid));
    },
    message(call(SUBMIT, { id: "item-001x" })),
    ctx => {
      feedback.push(JSON.stringify(ctx.messages.at(-1)));
      return message(call(SUBMIT, valid));
    },
  ]);
  const result = await client.run({
    ...config,
    tools: [{ ...tool(execute), inputSchema: schema }],
    prompt: 'Look up the item. Input data: {"pattern":".*"}',
    outputSchema: schema,
  });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0]?.[0]).toEqual(valid);
  expect(result).toEqual({ type: "structured", output: valid });
  expect(server.stats().retries.validation).toBe(1);
  expect(feedback).toHaveLength(2);
  for (const entry of feedback) expect(entry).toContain("/id");
});

test("bad patterns return the escaped schema pointer before inference for both schema inputs", async () => {
  const { client, provider, server } = await setup();
  for (const pattern of ["[z-a]", "^[", 42]) {
    const values = { type: "object", additionalProperties: { type: "string", pattern } };
    const schema = { type: "object", properties: { "a/b~c": { type: "array", items: values } } };
    const path = "/properties/a~1b~0c/items/additionalProperties/pattern";
    const tools = [tool(() => null), { ...tool(() => null), name: "second", inputSchema: schema }];
    await expect(client.createSession({ ...config, tools })).rejects.toMatchObject({
      code: codes.invalid,
      message: "Invalid pattern at /tools/1/inputSchema" + path,
    });
    await expect(client.run({ ...config, prompt: "go", outputSchema: schema })).rejects.toMatchObject({
      code: codes.invalid,
      message: "Invalid pattern at /outputSchema" + path,
    });
  }
  expect(provider.state.callCount).toBe(0);
  expect(server.stats().active).toBe(0);
});

test("an invalid output pattern ends a reused session before another inference", async () => {
  const { client, provider, server } = await setup();
  const session = await client.createSession(config);
  provider.setResponses([message("ready")]);
  await expect(session.prompt({ prompt: "start" })).resolves.toEqual({ type: "text", text: "ready" });

  const outputSchema = { type: "object", properties: { id: { type: "string", pattern: "[" } } };
  await expect(session.prompt({ prompt: "next", outputSchema })).rejects.toMatchObject({
    code: codes.invalid,
    message: "Invalid pattern at /outputSchema/properties/id/pattern",
  });
  await expect(session.prompt({ prompt: "again" })).rejects.toMatchObject({ code: codes.closed });
  expect(provider.state.callCount).toBe(1);
  expect(server.stats().active).toBe(0);
});
