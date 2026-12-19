import { setImmediate } from "node:timers/promises";

import { expect, test, vi } from "vitest";

import { connection } from "./connection.js";

test("the default prompt deadline follows the worker's advertised hour-long limit", async () => {
  const { client, receive, last } = connection();
  const opening = client.createSession({ worker: "general", model: "fake" });
  expect(last().method).toBe("workers/describe");
  receive({
    id: last().id,
    result: {
      id: "general",
      maxSessions: 8,
      idleMs: 300000,
      limits: { timeoutMs: 3600000, maxToolCalls: 128, maxTurns: 64, maxCorrections: 2, maxOutputBytes: 262144 },
    },
  });
  await setImmediate();
  expect(last().method).toBe("session/new");
  receive({ id: last().id, result: { sessionId: "s" } });
  const session = await opening;
  const timeout = vi.spyOn(AbortSignal, "timeout");
  try {
    const task = session.prompt({ prompt: "long job" });
    expect(timeout).toHaveBeenCalledWith(3610000);
    const result = { type: "text", text: "done" };
    receive({ id: last().id, result });
    await expect(task).resolves.toEqual(result);
  } finally {
    timeout.mockRestore();
  }
});
