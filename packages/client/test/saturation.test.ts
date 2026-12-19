import { setImmediate } from "node:timers/promises";

import { expect, test } from "vitest";

import { codes } from "@quasit/protocol";

import { connection } from "./connection.js";

const config = { worker: "general", model: "fake", timeoutMs: 5000 };
const result = { type: "text", text: "done" };

async function setup() {
  const link = connection();
  const { client, receive, last, sent } = link;
  async function open(sessionId: string) {
    const opening = client.createSession(config);
    receive({ id: last().id, result: { sessionId } });
    return opening;
  }
  const other = await open("other");
  const discovery: Promise<unknown>[] = [];
  function discover() {
    discovery.push(client.listModels(config.worker));
  }
  async function drain() {
    const replies = sent.filter(frame => frame.method === "models/list").map(({ id }) => ({ id, result: [] }));
    receive(...replies);
    await Promise.all(discovery);
  }
  return { ...link, other, open, discover, drain };
}

test("a disposable run keeps its result when another turn takes the last slot before cleanup", async () => {
  const { client, last, receive, sent, other, discover, drain } = await setup();
  const second = other.prompt({ prompt: "other", onUpdate: discover });
  const {
    id,
    params: { sessionId, turnId },
  } = last();
  const run = client.run({ ...config, prompt: "go" });
  receive({ id: last().id, result: { sessionId: "temp" } });
  await setImmediate();
  const prompt = last();
  expect(prompt.method).toBe("session/prompt");
  for (let i = 0; i < 126; i++) discover();
  receive(
    { id: prompt.id, result },
    { method: "session/update", params: { sessionId, turnId, event: { type: "text", delta: "x" } } },
  );
  await setImmediate();
  await expect(client.listWorkers()).rejects.toMatchObject({ code: codes.busy });
  await drain();
  expect(last()).toMatchObject({ method: "session/close", params: { sessionId: "temp" } });
  receive({ id: last().id, result: {} }, { id, result });
  await expect(run).resolves.toEqual(result);
  await expect(second).resolves.toEqual(result);
  expect(sent.filter(frame => frame.method === "session/close")).toHaveLength(1);
});

test.each(["signal", "listener"])("a saturated %s cancellation leaves unrelated requests connected", async reason => {
  const { last, receive, other, open, discover, drain } = await setup();
  const session = await open("a");
  const second = other.prompt({ prompt: "other" });
  const otherId = last().id;
  const controller = new AbortController();
  const first = session.prompt({
    prompt: "go",
    signal: controller.signal,
    onUpdate() {
      throw new Error("listener failure");
    },
  });
  const {
    id,
    params: { sessionId, turnId },
  } = last();
  for (let i = 0; i < 126; i++) discover();
  if (reason === "signal") controller.abort();
  else receive({ method: "session/update", params: { sessionId, turnId, event: { type: "text", delta: "x" } } });
  await setImmediate();
  expect(last().method).toBe("models/list");
  await drain();
  expect(last().method).toBe(reason === "signal" ? "session/cancel" : "session/close");
  receive(
    { id: last().id, result: {} },
    { id, error: { code: codes.cancelled, message: "cancelled" } },
    { id: otherId, result },
  );
  await expect(first).rejects.toMatchObject({ code: reason === "signal" ? codes.cancelled : codes.internal });
  await expect(second).resolves.toEqual(result);
});

test("long-running prompts alone cannot consume the last cancellation slot", async () => {
  const { open, other, last, receive, sent } = await setup();
  const sessions = await Promise.all(Array.from({ length: 127 }, (_, i) => open(String(i))));
  const jobs = sessions.map(session => session.prompt({ prompt: "go" }));
  await expect(other.prompt({ prompt: "busy" })).rejects.toMatchObject({ code: codes.busy });
  const cancel = sessions[0]?.cancel();
  expect(last().method).toBe("session/cancel");
  receive({ id: last().id, result: {} });
  await cancel;
  const prompts = sent.filter(frame => frame.method === "session/prompt");
  receive(...prompts.map(({ id }) => ({ id, result })));
  await Promise.all(jobs);
});
