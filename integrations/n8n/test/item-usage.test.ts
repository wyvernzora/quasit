import { expect, test } from "vitest";

import { codes, QuasitError, type TokenUsage } from "@quasit/client";

import { withUsage } from "../src/nodes/Quasit/item-usage.js";

import { endpoint, execution } from "./execution-fixture.js";
import { parserExecution, parserNode } from "./parser-fixture.js";

const first = { input: 3, cacheRead: 2, cacheWrite: 0, output: 4, totalTokens: 9, complete: true } as const;
const retried: TokenUsage = {
  input: 10,
  cacheRead: 6,
  cacheWrite: 4,
  cacheWrite1h: 2,
  output: 8,
  reasoning: 3,
  imageOutput: 1,
  totalTokens: 28,
  complete: true,
};

test("pairs each answer with its own SDK summary across retries, failure and missing counts", async () => {
  const server = await endpoint(({ prompt, update }) => {
    if (prompt === "Write first") return Promise.resolve({ type: "text", text: " first ", usage: first });
    if (prompt === "Write retry") {
      update({ type: "usage", input: 7, output: 2 });
      update({ type: "retry", reason: "provider" });
      update({ type: "usage", input: 13, output: 6 });
      return Promise.resolve({ type: "text", text: "second", usage: retried });
    }
    if (prompt === "Write fail") {
      update({ type: "usage", input: 90, output: 80 });
      return Promise.reject(new QuasitError(codes.provider, "failed"));
    }
    if (prompt === "Write absent") return Promise.resolve({ type: "text", text: "fourth" });
    return Promise.resolve({ type: "text", text: "last", usage: { output: 0, complete: false } });
  });
  const items = ["first", "retry", "fail", "absent", "partial"].map(name => ({ name }));
  const { context, run } = execution(server.port, items);
  context.continueOnFail = () => true;
  await expect(run()).resolves.toStrictEqual([
    [
      { json: { output: " first ", usage: { ...first, inputTokens: 5, outputTokens: 4 } }, pairedItem: { item: 0 } },
      { json: { output: "second", usage: { ...retried, inputTokens: 20, outputTokens: 8 } }, pairedItem: { item: 1 } },
      { json: { error: "Quasit model provider failed." }, pairedItem: { item: 2 } },
      { json: { output: "fourth" }, pairedItem: { item: 3 } },
      { json: { output: "last", usage: { output: 0, outputTokens: 0, complete: false } }, pairedItem: { item: 4 } },
    ],
  ]);
  expect(server.stats()).toMatchObject({ opened: 5, closed: 5, failed: 1, retries: { provider: 1 } });
});

test.each(["schema", "parser"])(
  "pairs %s output with worker usage even when the submission has its own usage",
  async outputMode => {
    const output = { usage: "submitted", nested: { output: [1, null] } };
    const schema = { type: "object", properties: { usage: { type: "string" }, nested: { type: "object" } } };
    let index = 0;
    const server = await endpoint(() =>
      Promise.resolve({ type: "structured", output, usage: index++ === 0 ? first : retried }),
    );
    const { context, run } =
      outputMode === "parser"
        ? parserExecution(server.port, {}, parserNode(schema))
        : parserExecution(server.port, { outputMode, outputSchema: JSON.stringify(schema) });
    context.getInputConnectionData.mockResolvedValue({
      parse: (text: string) => Promise.resolve(JSON.parse(text) as unknown),
    });
    await expect(run()).resolves.toStrictEqual([
      [
        { json: { output, usage: { ...first, inputTokens: 5, outputTokens: 4 } }, pairedItem: { item: 0 } },
        { json: { output, usage: { ...retried, inputTokens: 20, outputTokens: 8 } }, pairedItem: { item: 1 } },
      ],
    ]);
  },
);

test("preserves zeroes and partial counts without inventing missing or unsafe totals", () => {
  const zero = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, totalTokens: 0, complete: true } as const;
  expect(withUsage("ok", zero).usage).toStrictEqual({ ...zero, inputTokens: 0, outputTokens: 0 });
  const partial = { input: 2, cacheRead: 0, complete: false } as const;
  expect(withUsage("ok", partial).usage).toStrictEqual(partial);
  const known = { ...partial, cacheWrite: 3, output: 7, totalTokens: 11 };
  expect(withUsage("ok", known).usage).toStrictEqual({ ...known, inputTokens: 5, outputTokens: 7 });
  const unsafe = { ...partial, cacheWrite: Number.MAX_SAFE_INTEGER };
  expect(withUsage("ok", unsafe).usage).toStrictEqual(unsafe);
});
