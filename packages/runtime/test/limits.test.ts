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
