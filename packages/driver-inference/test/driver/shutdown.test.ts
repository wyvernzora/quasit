import { expect, test, vi } from "vitest";

import { codes } from "@quasit/core";

import type { Backend, Conversation } from "../../src/driver/runtime.js";
import { createHost } from "../../src/driver/host.js";

test("shutdown revokes running turns before waiting for a pending open", async () => {
  const delayed = Promise.withResolvers<Conversation>();
  const resume = Promise.withResolvers<undefined>();
  const write = vi.fn(() => true);
  const dispose = vi.fn();
  const settle = vi.fn(() => Promise.resolve());
  const conversation: Conversation = {
    dispose,
    async prompt(turn) {
      await resume.promise;
      await turn.call("write", {});
      return { type: "text", text: "done" };
    },
  };
  const open = vi.fn<Backend["open"]>().mockResolvedValueOnce(conversation).mockReturnValueOnce(delayed.promise);
  const runtime = createHost({ open, settle, models: [] }, {});
  const session = await runtime.createSession({
    model: "fake",
    tools: [{ name: "write", inputSchema: { type: "object" }, description: "Write", execute: write }],
  });
  const running = session.prompt({ prompt: "go" });
  const pending = runtime.createSession({ model: "fake" });
  const closing = runtime.close();
  resume.resolve(undefined);
  await expect(running).rejects.toMatchObject({ code: codes.cancelled });
  expect(write).not.toHaveBeenCalled();
  expect(settle).not.toHaveBeenCalled();
  delayed.resolve({ ...conversation });
  await expect(pending).rejects.toMatchObject({ code: codes.closed });
  await closing;
  expect(dispose).toHaveBeenCalledTimes(2);
  expect(settle).toHaveBeenCalledOnce();
  expect(runtime.stats().active).toBe(0);
});
