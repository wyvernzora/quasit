import { setImmediate } from "node:timers/promises";

import { expect, test } from "vitest";

import { codes } from "@quasit/protocol";

import { connection } from "./connection.js";

async function setup() {
  const link = connection();
  const opening = link.client.createSession({ worker: "general", model: "fake", timeoutMs: 5000 });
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
  expect(last().method).toBe("session/close");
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

test("a failed final update closes an explicit session even when the worker has already finished", async () => {
  const { session, last, receive } = await setup();
  const pending = session.prompt({
    prompt: "go",
    onUpdate() {
      throw new Error("listener failed");
    },
  });
  const {
    id,
    params: { sessionId, turnId },
  } = last();
  receive(
    { method: "session/update", params: { sessionId, turnId, event: { type: "text", delta: "final" } } },
    { id, result: { type: "text", text: "done" } },
  );
  expect(last()).toMatchObject({ method: "session/close", params: { sessionId } });
  receive({ id: last().id, result: {} });
  await expect(pending).rejects.toMatchObject({ code: codes.internal });
  await expect(session.prompt({ prompt: "again" })).rejects.toMatchObject({ code: codes.closed });
});
