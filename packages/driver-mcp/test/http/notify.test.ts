import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { afterEach, expect, it, vi } from "vitest";

import { connectMcp } from "../mcp-server.js";
import { serveRaw } from "../support/raw-mcp.js";

afterEach(() => {
  vi.useRealTimers();
});

/** A server that holds each call's stream open and passes each cancellation's response to `cancelled`. */
async function cancelling(cancelled: (response: ServerResponse) => void) {
  const closed = Promise.withResolvers<string>();
  const started = Promise.withResolvers<boolean>();
  const received = Promise.withResolvers<boolean>();
  const server = await serveRaw([{ name: "slow", inputSchema: { type: "object" } }], (message, response) => {
    if (message.method === "tools/call") {
      response.writeHead(200, { "content-type": "text/event-stream" }).write(": working\n\n");
      started.resolve(true);
    } else if (message.method === "notifications/cancelled") {
      response.on("close", () => {
        closed.resolve("closed");
      });
      cancelled(response);
      received.resolve(true);
    } else {
      return false;
    }
    return true;
  });
  const [tool] = await connectMcp(server.url).list(AbortSignal.timeout(5000));
  const controller = new AbortController();
  const call = tool?.execute({}, controller.signal);
  await started.promise;
  return { closed: closed.promise, received: received.promise, controller, call };
}

it("closes a cancellation's response at once though the server holds its body open", async () => {
  const { closed, controller, call } = await cancelling(response => {
    response.writeHead(202).write("x");
  });
  controller.abort();
  await expect(call).rejects.toThrow("Call failed for policy/slow");
  expect(await Promise.race([closed, delay(2000).then(() => "open")])).toBe("closed");
});

it("abandons a cancellation whose response headers never arrive after the SDK's request timeout", async () => {
  const { closed, received, controller, call } = await cancelling(() => undefined);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  controller.abort();
  await expect(call).rejects.toThrow("Call failed for policy/slow");
  await received;
  await vi.advanceTimersByTimeAsync(59000);
  expect(await Promise.race([closed, Promise.resolve("open")])).toBe("open");
  await vi.advanceTimersByTimeAsync(1000);
  vi.useRealTimers();
  expect(await Promise.race([closed, delay(2000).then(() => "open")])).toBe("closed");
});
