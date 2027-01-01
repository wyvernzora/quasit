import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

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
