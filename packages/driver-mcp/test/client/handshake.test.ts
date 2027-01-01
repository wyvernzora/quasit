import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { afterEach, expect, it, vi } from "vitest";

import { connectionsOf } from "@quasit/connections";
import { mcpConnection } from "@quasit/driver-mcp";

import { secretsOf } from "../../../connections/test/secrets.js";
import { serveRaw } from "../support/raw-mcp.js";

afterEach(() => {
  vi.useRealTimers();
});

/** A server whose first `count` handshakes stall: it never sends headers for `notifications/initialized`. */
async function stalling(count: number) {
  const held: ServerResponse[] = [];
  const stalled = Promise.withResolvers<boolean>();
  const server = await serveRaw([{ name: "ping", inputSchema: { type: "object" } }], (message, response) => {
    if (message.method !== "notifications/initialized" || held.length >= count) {
      return false;
    }
    held.push(response);
    stalled.resolve(true);
    return true;
  });
  const connections = connectionsOf({ policy: { driver: "mcp", url: server.url } }, secretsOf({}), {
    mcp: mcpConnection,
  });
  const [source] = connections.sources;
  if (!source) {
    throw new Error("Expected the policy source");
  }
  return { ...server, connections, source, stalled: stalled.promise };
}

it("stops waiting when the caller aborts and closes promptly during a stalled handshake", async () => {
  const { connections, source, stalled } = await stalling(1);
  const controller = new AbortController();
  const listing = source.list(controller.signal);
  await stalled;
  controller.abort();
  await expect(listing).rejects.toThrow();
  const waiting = source.list(new AbortController().signal).catch((error: unknown) => error);
  const outcome = await Promise.race([connections.close().then(() => "closed"), delay(2000).then(() => "waiting")]);
  expect(outcome).toBe("closed");
  await expect(waiting).resolves.toBeInstanceOf(Error);
  await expect(source.list(AbortSignal.timeout(2000))).rejects.toThrow("Connection closed");
});

it("bounds a handshake that its caller abandoned, so a later run connects again", async () => {
  const { connections, source, stalled, methods } = await stalling(1);
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const controller = new AbortController();
    const abandoned = source.list(controller.signal);
    await stalled;
    controller.abort();
    await expect(abandoned).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(60000);
    const later = source.list(AbortSignal.timeout(2000));
    await expect(later).resolves.toHaveLength(1);
    expect(methods.filter(method => method === "initialize")).toHaveLength(2);
  } finally {
    vi.useRealTimers();
    // The server ends any response it still holds when the test finishes.
    void connections.close();
  }
});
