import { retryReasons } from "./model.js";
import { closed, count, flag, json, text } from "./parts.js";

const counts = { input: count, output: count, cacheRead: count, cacheWrite: count, totalTokens: count };
const breakdowns = { cacheWrite1h: count, reasoning: count, imageOutput: count };
export const usage = {
  oneOf: [
    closed({ ...counts, complete: { const: true } }, breakdowns),
    closed({ complete: { const: false } }, { ...counts, ...breakdowns }),
  ],
};

const jsonList = { type: "array", items: json };

export const modelAsk = {
  required: {
    attempt: count,
    provider: text,
    model: text,
    summary: { type: "boolean" },
    kept: count,
    messages: jsonList,
  },
  optional: {
    retry: { enum: retryReasons },
    head: closed({ options: json }, { systemPrompt: text, tools: jsonList }),
  },
};

const failure = closed({ category: { enum: ["auth", "model", "other"] } }, { overflow: flag, retryable: flag });

export const modelAnswer = {
  type: "object",
  oneOf: [closed({ response: json }, { failure }), closed({ unsent: { const: "connection" } }), closed({ lost: flag })],
};
