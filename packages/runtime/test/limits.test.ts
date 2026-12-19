import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { codes } from "@quasit/protocol";

import { config, tool, setup } from "./fixture.js";

test("enforces model, tool and output ceilings before another request or effect", async () => {
  const { client, provider, server } = await setup({
    limits: { maxTurns: 1, maxToolCalls: 1, maxOutputBytes: 512 },
  });
  const execute = vi.fn(() => 0);
  provider.setResponses([
    message([call("lookup", {}), call("lookup", {})]),
    message("a".repeat(800)),
    message(call("lookup", {})),
    message("unexpected"),
  ]);
  const run = () =>
    client.run({
      ...config,
      prompt: "go",
      tools: [tool(execute)],
      maxTurns: 100,
      maxToolCalls: 50,
    });
  await expect(run()).rejects.toMatchObject({ code: codes.limit });
  expect(execute).not.toHaveBeenCalled();
  await expect(run()).rejects.toMatchObject({ code: codes.limit });
  await expect(run()).rejects.toMatchObject({ code: codes.limit });
  expect(provider.state.callCount).toBe(3);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(server.stats().active).toBe(0);
});

test("charges validation feedback before the next model request", async () => {
  const { client, provider } = await setup();
  const invalid = message(call("lookup", { count: "oops" }));
  const final = message("ok");
  const maxOutputBytes = Buffer.byteLength(JSON.stringify(invalid.content));
  const lookup = { ...tool(() => null), inputSchema: { type: "object", properties: { count: { type: "integer" } } } };
  provider.setResponses([invalid, final]);
  await expect(client.run({ ...config, prompt: "go", tools: [lookup], maxOutputBytes })).rejects.toMatchObject({
    code: codes.limit,
  });
  expect(provider.state.callCount).toBe(1);
});

test("counts a successful tool response exactly once", async () => {
  const { client, provider } = await setup();
  const request = message(call("lookup", {}));
  const final = message("ok");
  const output = "result";
  const maxOutputBytes = Buffer.byteLength(
    JSON.stringify(request.content) + JSON.stringify(output) + JSON.stringify(final.content),
  );
  provider.setResponses([request, final]);
  await expect(
    client.run({ ...config, prompt: "go", tools: [tool(() => output)], maxOutputBytes }),
  ).resolves.toMatchObject({
    type: "text",
    text: "ok",
  });
});
