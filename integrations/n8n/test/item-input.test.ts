import { expect, test } from "vitest";

import { endpoint, execution } from "./execution-fixture.js";
import { data } from "./fixture.js";

test.each([
  { promptType: "auto" },
  { promptType: "unknown" },
  { prompt: null },
  { prompt: "   " },
  { prompt: {} },
  { prompt: "ok", model: "" },
  { prompt: "ok", worker: "" },
  { prompt: "ok", options: { timeoutSeconds: 0 } },
  { prompt: "ok", options: { timeoutSeconds: 1.5 } },
  { prompt: "ok", options: { timeoutSeconds: "5s" } },
])("rejects invalid parameters before connecting %j", async settings => {
  const { run, context } = execution(0, [{}], settings);
  await expect(run()).rejects.toMatchObject({ context: { itemIndex: 0 } });
  expect(context.getCredentials).not.toHaveBeenCalled();
});

test("rejects non-text and blank chat input without evaluating the hidden prompt", async () => {
  const { context, run } = execution(0, [{ chatInput: 15 }, { chatInput: "  " }], {
    promptType: "auto",
    prompt: "fallback",
  });
  context.continueOnFail = () => true;
  await expect(run()).resolves.toEqual([
    [0, 1].map(item => ({
      json: { error: "Expected a non-empty string in chatInput." },
      pairedItem: { item },
    })),
  ]);
  expect(context.getCredentials).not.toHaveBeenCalled();
});

test("expression and credential errors exclude raw diagnostics", async () => {
  const { context, run } = execution(0, [{}, {}], { prompt: "test" });
  context.continueOnFail = () => true;
  context.getNodeParameter.mockImplementationOnce(() => {
    throw new Error(data.token);
  });
  context.getCredentials.mockRejectedValue(new Error(data.token));
  await expect(run()).resolves.toEqual([
    [
      { json: { error: "n8n could not evaluate the promptType parameter." }, pairedItem: { item: 0 } },
      {
        json: { error: "n8n could not read the selected Quasit credential. Check its settings and expressions." },
        pairedItem: { item: 1 },
      },
    ],
  ]);
});

test.each([
  [{ worker: "missing" }, "worker or model unavailable"],
  [{ model: "missing" }, "Model unavailable"],
  [{ reasoningEffort: "low" }, "Reasoning effort unavailable"],
] as const)("rejects stale selections before inference %j", async (settings, message) => {
  const server = await endpoint(() => Promise.reject(new Error("unexpected prompt")));
  const { run } = execution(server.port, [{}], { ...settings, prompt: "test" });
  await expect(run()).rejects.toThrow(message);
  expect(server.open).not.toHaveBeenCalled();
});
