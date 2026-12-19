import { expect, test, vi } from "vitest";

import { codes, QuasitError } from "../src/errors.js";
import { PendingRequests } from "../src/pending.js";
import { maxPending } from "../src/limits.js";

test.each(["success", "error"])("an aborted tool holds its slot until a late %s reply", async outcome => {
  const sent: { id: string; method: string }[] = [];
  const close = vi.fn();
  const pending = new PendingRequests(frame => {
    sent.push(frame as (typeof sent)[number]);
  }, close);
  const params = { sessionId: "s", turnId: "t", callId: "c", name: "lookup", arguments: {} };
  const controller = new AbortController();
  const onResponse = vi.fn();
  const tool = pending.call("tools/call", params, controller.signal, onResponse);
  const rest = Array.from({ length: maxPending - 1 }, () =>
    pending.call("tools/call", params, new AbortController().signal),
  );
  const queued = pending.call("session/close", { sessionId: "other" }, new AbortController().signal);
  const error = new QuasitError(codes.cancelled, "cancelled");
  controller.abort(error);
  await expect(tool).rejects.toBe(error);
  await expect(pending.call("tools/call", params, new AbortController().signal)).rejects.toMatchObject({
    code: codes.busy,
  });
  expect(sent).toHaveLength(maxPending);
  const first = sent[0];
  if (!first) throw new Error("Missing request");
  const late = { jsonrpc: "2.0" as const, id: first.id };
  pending.receive(
    outcome === "success"
      ? { ...late, result: { output: null } }
      : { ...late, error: { code: codes.tool, message: "late" } },
  );
  expect(onResponse).not.toHaveBeenCalled();
  expect(sent).toHaveLength(maxPending + 1);
  expect(sent.at(-1)?.method).toBe("session/close");
  for (const { id, method } of sent.slice(1))
    pending.receive({ jsonrpc: "2.0", id, result: method === "session/close" ? {} : { output: null } });
  await Promise.all([...rest, queued]);
  expect(close).not.toHaveBeenCalled();
});
