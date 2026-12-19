import { once } from "node:events";
import { connect } from "node:net";

import { expect, test, vi } from "vitest";

import { codes, VERSION } from "@quasit/protocol";
import { listen } from "@quasit/worker";

import { configure } from "../src/options.js";

const token = "fixture";
const runtime = { models: [], open: vi.fn(), settle: () => Promise.resolve() };

test.each([
  [{ version: VERSION, token: "wrong" }, codes.unauthorized],
  [{ version: VERSION + 1, token }, codes.version],
  [{ version: VERSION }, codes.invalid],
] as const)("a failed initialization returns one error and rejects pipelined retries (%j)", async (params, code) => {
  const server = await listen({ token, runtime });
  const socket = connect(server.port, "127.0.0.1");
  try {
    const closed = once(socket, "close", { signal: AbortSignal.timeout(3000) });
    let replies = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      replies += chunk;
    });
    const frames = [
      { id: 1, method: "initialize", params },
      { id: 2, method: "initialize", params: { version: VERSION, token } },
      { id: 3, method: "session/new", params: { worker: "general", model: "fake" } },
    ];
    socket.write(frames.map(frame => JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n").join(""));
    await closed;
    expect(JSON.parse(replies)).toMatchObject({ id: 1, error: { code } });
    expect(runtime.open).not.toHaveBeenCalled();
  } finally {
    socket.destroy();
    await server.close();
  }
});

test("non-loopback workers reject short tokens before listening", () => {
  const options = { host: "0.0.0.0", runtime, tls: { cert: Buffer.alloc(0), key: Buffer.alloc(0) } };
  expect(() => configure({ ...options, token })).toThrow("at least 32 characters");
  expect(() => configure({ ...options, token: "a".repeat(32) })).not.toThrow();
});
