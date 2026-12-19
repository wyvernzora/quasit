import { setImmediate } from "node:timers/promises";

import { expect, test, vi } from "vitest";

import { codes } from "@quasit/protocol";

import { connection } from "./connection.js";

test.each(["success", "failure"])(
  "a close failure preserves prompt %s and reports cleanup separately",
  async outcome => {
    const { client, last, receive } = connection();
    const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    try {
      const job = client.run({
        worker: "general",
        model: "fake",
        timeoutMs: 5000,
        prompt: "run",
        outputSchema: { type: "object" },
      });
      receive({ id: last().id, result: { sessionId: "a" } });
      await setImmediate();
      const result = { type: "structured", output: { count: 42 } };
      const error = { code: codes.provider, message: "prompt failed" };
      receive({ id: last().id, ...(outcome === "success" ? { result } : { error }) });
      await setImmediate();
      expect(last().method).toBe("session/close");
      receive({ id: last().id, error: { code: codes.busy, message: "sensitive data" } });
      if (outcome === "success") await expect(job).resolves.toEqual(result);
      else await expect(job).rejects.toMatchObject(error);
      expect(warning).toHaveBeenCalledExactlyOnceWith("Quasit could not confirm session cleanup", {
        code: "QUASIT_CLEANUP_FAILED",
      });
    } finally {
      warning.mockRestore();
    }
  },
);

test("an overdue close leaves unrelated requests connected and discards a late reply", async () => {
  const { client, last, receive } = connection();
  const opening = client.createSession({ worker: "general", model: "fake", timeoutMs: 5000 });
  receive({ id: last().id, result: { sessionId: "a" } });
  const session = await opening;
  const timer = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(timer.signal);
  const closing = session.close();
  timeout.mockRestore();
  const { id } = last();
  const other = client.listWorkers();
  timer.abort();
  await expect(closing).rejects.toMatchObject({ code: codes.timeout });
  receive({ id, result: {} }, { id: last().id, result: [] });
  await expect(other).resolves.toEqual([]);
});
