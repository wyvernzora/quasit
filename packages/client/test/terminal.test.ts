import { setImmediate } from "node:timers/promises";

import { expect, test, vi } from "vitest";

import { codes } from "@quasit/protocol";

import { connection } from "./connection.js";

const config = { worker: "general", model: "fake", timeoutMs: 5000 };
const result = { type: "text", text: "done" };

test.each(["success", "error"])("ignores updates and rejects tools after a coalesced %s response", async outcome => {
  const { client, last, receive, sent } = connection();
  const execute = vi.fn(() => 0);
  const onUpdate = vi.fn();
  const opening = client.createSession({
    ...config,
    tools: [{ name: "lookup", description: "test", inputSchema: { type: "object" }, execute }],
  });
  receive({ id: last().id, result: { sessionId: "a" } });
  const session = await opening;
  const pending = session.prompt({ prompt: "run", onUpdate });
  const {
    id,
    params: { sessionId, turnId },
  } = last();
  expect(last().params).not.toHaveProperty("includeUsage");
  const turn = { sessionId, turnId };
  receive(
    outcome === "success" ? { id, result } : { id, error: { code: codes.limit, message: "failed" } },
    { method: "session/update", params: { ...turn, event: { type: "text", delta: "late" } } },
    { id: "late", method: "tools/call", params: { ...turn, callId: "late", name: "lookup", arguments: {} } },
  );
  if (outcome === "success") await expect(pending).resolves.toEqual(result);
  else await expect(pending).rejects.toMatchObject({ code: codes.limit });
  await setImmediate();
  expect(onUpdate).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  expect(sent.at(-1)).toMatchObject({ id: "late", error: { code: codes.closed } });
});

test("a saturated connection allows retrying and sharing the close request", async () => {
  const { client, last, receive, sent } = connection();
  const opening = client.createSession(config);
  receive({ id: last().id, result: { sessionId: "a" } });
  const session = await opening;
  const requests = Array.from({ length: 128 }, () => client.listModels(config.worker));
  const queued = session.close();
  expect(session.close()).toBe(queued);
  expect(last().method).toBe("models/list");
  receive(...sent.slice(1).map(({ id }) => ({ id, result: [] })));
  await Promise.all(requests);
  expect(last().method).toBe("session/close");
  receive({ id: last().id, error: { code: codes.busy, message: "try again" } });
  await expect(queued).rejects.toMatchObject({ code: codes.busy });
  const first = session.close();
  const second = session.close();
  expect(last().method).toBe("session/close");
  receive({ id: last().id, result: {} });
  await Promise.all([first, second]);
  await session.close();
  expect(sent.filter(frame => frame.method === "session/close")).toHaveLength(2);
});
