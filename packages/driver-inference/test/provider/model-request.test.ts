import { expect, test } from "vitest";
import type { Message, TextContent, ToolCall } from "@earendil-works/pi-ai";

import { modelRequest } from "../../src/provider/model-request.js";
import { piMessage } from "../support/response.js";

const place = { path: "0", attempt: 3, provider: "faux", model: "faux-1", summary: false };

function conversation(timestamp: number, durationMs: number): Message[] {
  const host = { timestamp, durationMs };
  const tool = { name: "lookup", description: "Find", parameters: { type: "object" }, execute: () => "private" };
  return [
    { role: "system", content: "Classify", toolsAdded: [tool], timestamp },
    { role: "system", content: "", toolsRemoved: [{ name: "old" }], timestamp },
    { role: "user", content: [{ type: "text", text: "hi" }], timestamp },
    {
      ...piMessage({ stopReason: "toolUse", responseId: "r-1", providerThinkingLevel: "high", ...host }),
      errorMessage: "private",
      content: [
        { type: "thinking", thinking: "", thinkingSignature: "sealed", redacted: true },
        { type: "text", text: "so", textSignature: "signed" },
        { type: "toolCall", id: "c-1", name: "lookup", namespace: "n", thoughtSignature: "t", arguments: { count: 1 } },
      ],
    },
    {
      role: "toolResult",
      toolCallId: "c-1",
      toolName: "lookup",
      content: [{ type: "text", text: "found" }],
      details: "private",
      isError: false,
      ...host,
    },
  ];
}

test("holds all the model can see, with continuation fields, and nothing of the host", () => {
  const messages = conversation(1, 2);
  const request = modelRequest(place, { messages });
  expect(request).toStrictEqual({
    ...place,
    options: {},
    messages: [
      {
        role: "system",
        content: "Classify",
        toolsAdded: [{ name: "lookup", description: "Find", parameters: { type: "object" } }],
      },
      { role: "system", content: "", toolsRemoved: [{ name: "old" }] },
      { role: "user", content: [{ type: "text", text: "hi" }] },
      {
        role: "assistant",
        api: "faux-api",
        provider: "faux",
        model: "faux-1",
        responseId: "r-1",
        providerThinkingLevel: "high",
        stopReason: "toolUse",
        content: messages[3]?.content,
      },
      {
        role: "toolResult",
        toolCallId: "c-1",
        toolName: "lookup",
        content: [{ type: "text", text: "found" }],
        isError: false,
      },
    ],
  });
  expect(modelRequest(place, { messages: conversation(8, 9) })).toStrictEqual(request);
});

test("shares nothing with the messages, which Pi goes on to change", () => {
  const messages = conversation(1, 2);
  const request = modelRequest(place, { messages });
  const before = structuredClone(request);
  const [text] = messages[2]?.content as [TextContent];
  const [, , called] = messages[3]?.content as [unknown, unknown, ToolCall];
  text.text = "changed";
  called.arguments.count = 2;
  expect(request).toStrictEqual(before);
});

test("holds each supplied option that changes the answer, and no other", () => {
  const options = {
    reasoning: "high",
    thinkingBudgets: { high: 100 },
    toolChoice: "none",
    temperature: 0,
    samplingParams: { top_p: 0.5 },
    maxTokens: 10,
  } as const;
  const sent = { ...options, apiKey: "private", headers: { a: "private" }, sessionId: "s", transport: "sse" } as const;
  expect(modelRequest(place, { messages: [] }, sent)).toStrictEqual({ ...place, options, messages: [] });
});
