import { expect, test } from "vitest";

import { codes, QuasitError } from "@quasit/client";

import { endpoint, execution, NodeOperationError } from "./execution-fixture.js";
import { data } from "./fixture.js";

const items = [{ name: "one" }, { name: "two" }, { name: "three" }];

async function batch() {
  const prompts: string[] = [];
  const server = await endpoint(({ prompt, update }) => {
    prompts.push(prompt);
    update({ type: "text", delta: "progress only" });
    if (prompt === "Write two") return Promise.reject(new QuasitError(codes.provider, data.token));
    return Promise.resolve({ type: "text", text: "Answer to " + prompt });
  });
  return { ...execution(server.port, items), ...server, prompts };
}

test("runs expressions sequentially in fresh sessions and pairs errors without replaying the failed item", async () => {
  const { context, run, prompts, stats, open, dispose } = await batch();
  context.continueOnFail = () => true;
  await expect(run()).resolves.toEqual([
    [
      { json: { output: "Answer to Write one" }, pairedItem: { item: 0 } },
      { json: { error: "Quasit model provider failed." }, pairedItem: { item: 1 } },
      { json: { output: "Answer to Write three" }, pairedItem: { item: 2 } },
    ],
  ]);
  expect(prompts).toEqual(["Write one", "Write two", "Write three"]);
  expect(stats()).toMatchObject({ active: 0, opened: 3, closed: 3, capacityRejections: 0 });
  expect(dispose).toHaveBeenCalledTimes(3);
  for (const [session, limits] of open.mock.calls) {
    expect(session).toMatchObject({ worker: "general", model: "example/text", timeoutMs: 120000 });
    expect(session).not.toHaveProperty("reasoningEffort");
    expect(limits.timeoutMs).toBe(120000);
  }
});

test("stop mode raises an indexed n8n error and never starts the third item", async () => {
  const { run, prompts, stats } = await batch();
  const job = run();
  await expect(job).rejects.toBeInstanceOf(NodeOperationError);
  await expect(job).rejects.toMatchObject({
    message: "Quasit model provider failed.",
    context: { itemIndex: 1 },
  });
  expect(prompts).toEqual(["Write one", "Write two"]);
  expect(stats()).toMatchObject({ active: 0, opened: 2, closed: 2 });
});

test("automatic mode preserves the exact chat input, explicit off and a 1,800 second timeout", async () => {
  const server = await endpoint(({ prompt }) => Promise.resolve({ type: "text", text: prompt }));
  const { run, context } = execution(server.port, [{ chatInput: " first " }, { chatInput: "second" }], {
    promptType: "auto",
    reasoningEffort: "off",
    options: { timeoutSeconds: 1800 },
  });
  await expect(run()).resolves.toEqual([
    [
      { json: { output: " first " }, pairedItem: { item: 0 } },
      { json: { output: "second" }, pairedItem: { item: 1 } },
    ],
  ]);
  expect(context.getNodeParameter.mock.calls.some(([name]) => name === "prompt")).toBe(false);
  for (const [session, limits] of server.open.mock.calls) {
    expect(session.reasoningEffort).toBe("off");
    expect(limits.timeoutMs).toBe(1800000);
  }
});

test("progress cannot supply an answer when the final text is empty", async () => {
  const server = await endpoint(({ update }) => {
    update({ type: "text", delta: "narration" });
    return Promise.resolve({ type: "text", text: " \n" });
  });
  const { run } = execution(server.port, [{ name: "one" }]);
  await expect(run()).rejects.toThrow("no text answer");
  expect(server.stats().active).toBe(0);
});

test("no inputs require no credentials", async () => {
  const { context, run } = execution(0, []);
  await expect(run()).resolves.toEqual([[]]);
  expect(context.getCredentials).not.toHaveBeenCalled();
});
