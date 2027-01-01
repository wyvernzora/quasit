import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { afterEach, expect, it, vi } from "vitest";

import { openMcp } from "../mcp-server.js";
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
  const { policy, close } = openMcp(server.url);
  const [tool] = await policy.list(AbortSignal.timeout(5000));
  const controller = new AbortController();
  const call = tool?.execute({}, controller.signal);
  await started.promise;
  return { closed: closed.promise, received: received.promise, controller, call, close };
}

it.each([
  ["with a body", 202, "x"],
  // Its status has none, but this server never ends it.
  ["without a body", 205, undefined],
])("closes a cancellation's response %s at once though the server holds it open", async (_, status, body) => {
  const { closed, controller, call } = await cancelling(response => {
    response.writeHead(status, { "transfer-encoding": "chunked" }).flushHeaders();
    if (body) {
      response.write(body);
    }
  });
  controller.abort();
  await expect(call).rejects.toThrow("Call failed for policy/slow");
  expect(await Promise.race([closed, delay(2000).then(() => "open")])).toBe("closed");
});

it("closes within five seconds though the server never answers a cancellation", async () => {
  const { closed, received, controller, call, close } = await cancelling(() => undefined);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  controller.abort();
  await expect(call).rejects.toThrow("Call failed for policy/slow");
  const closing = close();
  await received;
  await vi.advanceTimersByTimeAsync(4900);
  expect(await Promise.race([closed, Promise.resolve("open")])).toBe("open");
  await vi.advanceTimersByTimeAsync(100);
  vi.useRealTimers();
  expect(await Promise.race([closing.then(() => "closed"), delay(2000).then(() => "open")])).toBe("closed");
  expect(await Promise.race([closed, delay(2000).then(() => "open")])).toBe("closed");
});
