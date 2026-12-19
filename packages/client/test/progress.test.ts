import { setImmediate } from "node:timers/promises";

import { expect, test } from "vitest";

import { codes } from "@quasit/protocol";

import { connection } from "./connection.js";

async function setup() {
  const link = connection();
  const opening = link.client.createSession({ worker: "general", model: "fake" });
  link.receive({ id: link.last().id, result: { sessionId: "s" } });
  const session = await opening;
  function progress() {
    const { sessionId, turnId } = link.last().params;
    link.receive({ method: "session/update", params: { sessionId, turnId, event: { type: "text", delta: "hello" } } });
  }
  return { ...link, session, progress };
}

test("an async listener failure cancels its own turn and hides the original error", async () => {
  const { session, progress, last, receive } = await setup();
  const pending = session.prompt({ prompt: "go", onUpdate: () => Promise.reject(new Error("private")) });
  const { id } = last();
  progress();
  await setImmediate();
  expect(last().method).toBe("session/cancel");
  receive({ id: last().id, result: {} }, { id, error: { code: codes.cancelled, message: "cancelled" } });
  await expect(pending).rejects.toMatchObject({ code: codes.internal, message: "Progress listener failed" });
});

test("a late listener rejection cannot cancel the next prompt", async () => {
  const { session, progress, last, receive } = await setup();
  const listener = Promise.withResolvers<undefined>();
  const pending = session.prompt({ prompt: "one", onUpdate: () => listener.promise });
  const result = { type: "text", text: "ok" };
  progress();
  receive({ id: last().id, result });
  await pending;
  const next = session.prompt({ prompt: "two" });
  const { id } = last();
  listener.reject(new Error("too late"));
  await setImmediate();
  expect(last().id).toBe(id);
  receive({ id, result });
  await expect(next).resolves.toEqual(result);
});
