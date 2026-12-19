import { expect, test } from "vitest";

import { FrameReader } from "../src/framing.js";

function read(frame: unknown) {
  return [...new FrameReader().read(Buffer.from(JSON.stringify(frame) + "\n"))];
}

test("envelopes distinguish requests, notifications, successful replies and errors", () => {
  const base = { jsonrpc: "2.0", id: 0 };
  for (const frame of [
    { ...base, method: "workers/list", params: {} },
    { jsonrpc: "2.0", method: "session/update", params: {} },
    { ...base, result: null },
    { ...base, error: { code: -32601, message: "Unknown method" } },
  ])
    expect(read(frame)).toEqual([frame]);
});

test("malformed frames are rejected before dispatch", () => {
  const request = { jsonrpc: "2.0", id: "a", method: "workers/list", params: {} };
  for (const invalid of [
    [request],
    { ...request, id: 1.1 },
    { ...request, id: "x".repeat(129) },
    { ...request, id: Number.MAX_SAFE_INTEGER + 1 },
    { ...request, result: {} },
    { ...request, jsonrpc: "1.0" },
    { jsonrpc: "2.0", id: 1 },
    { jsonrpc: "2.0", id: 1, error: { code: "bad", message: "bad" } },
  ])
    expect(() => read(invalid)).toThrow();
});
