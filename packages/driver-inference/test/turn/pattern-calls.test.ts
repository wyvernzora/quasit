import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { codes } from "@quasit/core";

import type { Tool } from "../../src/driver/contract.js";
import { SUBMIT } from "../../src/index.js";
import { config, setup, tool } from "../support/fixture.js";

test("invalid identifiers never reach callbacks or complete structured turns", async () => {
  const { runtime, provider } = await setup();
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
  const result = await runtime.run({
    ...config,
    tools: [{ ...tool(execute), inputSchema: schema }],
    prompt: 'Look up the item. Input data: {"pattern":".*"}',
    outputSchema: schema,
  });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0]?.[0]).toEqual(valid);
  expect(result).toHaveProperty("output", valid);
  expect(runtime.stats().retries.validation).toBe(1);
  expect(feedback).toHaveLength(2);
  for (const entry of feedback) {
    expect(entry).toContain("/id");
  }
});

test("bad patterns return the escaped schema pointer before inference for both schema inputs", async () => {
  const { runtime, provider } = await setup();
  for (const pattern of ["[z-a]", "^[", 42]) {
    const values = { type: "object", additionalProperties: { type: "string", pattern } };
    const schema = { type: "object", properties: { "a/b~c": { type: "array", items: values } } };
    const path = "/properties/a~1b~0c/items/additionalProperties/pattern";
    const tools = [tool(() => null), { ...tool(() => null), name: "second", inputSchema: schema }];
    await expect(runtime.createSession({ ...config, tools })).rejects.toMatchObject({
      code: codes.invalid,
      message: "Invalid pattern at /tools/1/inputSchema" + path,
    });
    await expect(runtime.run({ ...config, prompt: "go", outputSchema: schema })).rejects.toMatchObject({
      code: codes.invalid,
      message: "Invalid pattern at /outputSchema" + path,
    });
  }
  expect(provider.state.callCount).toBe(0);
  expect(runtime.stats().active).toBe(0);
});

test("an invalid output pattern ends a reused session before another inference", async () => {
  const { runtime, provider } = await setup();
  const session = await runtime.createSession(config);
  provider.setResponses([message("ready")]);
  await expect(session.prompt({ prompt: "start" })).resolves.toMatchObject({ type: "text", text: "ready" });

  const outputSchema = { type: "object", properties: { id: { type: "string", pattern: "[" } } };
  await expect(session.prompt({ prompt: "next", outputSchema })).rejects.toMatchObject({
    code: codes.invalid,
    message: "Invalid pattern at /outputSchema/properties/id/pattern",
  });
  await expect(session.prompt({ prompt: "again" })).rejects.toMatchObject({ code: codes.closed });
  expect(provider.state.callCount).toBe(1);
  expect(runtime.stats().active).toBe(0);
});
