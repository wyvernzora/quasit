import { setTimeout as delay } from "node:timers/promises";

import { ProtocolError } from "@modelcontextprotocol/client";
import { expect, it, vi } from "vitest";

import { mcpLink } from "../../src/client/link.js";
import { endedWithoutResult } from "../../src/client/stream-end.js";
import { mcpFetch } from "../../src/http/fetch.js";
import { serveRaw } from "../support/raw-mcp.js";

vi.mock(import("../../src/http/fetch.js"), { spy: true });

it("reports no error for a stream that delivers its result and then ends", async () => {
  const server = await serveRaw([{ name: "ping", inputSchema: { type: "object" } }], (message, response) => {
    if (message.method !== "tools/call") {
      return false;
    }
    const event = JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { content: [] } });
    response.writeHead(200, { "content-type": "text/event-stream" }).end(`event: message\ndata: ${event}\n\n`);
    return true;
  });
  const { client, ready } = mcpLink(new URL(server.url), undefined, () => undefined);
  try {
    await ready;
    const errors: Error[] = [];
    client.onerror = error => errors.push(error);
    await client.callTool({ name: "ping", arguments: {} });
    await client.callTool({ name: "ping", arguments: {} });
    // A later exchange over the network lets each earlier stream's end be handled first.
    await client.listTools();
    expect(errors).toEqual([]);
  } finally {
    await client.close();
  }
});

const bodies = [
  ["only a notification", '{"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info","data":"x"}}'],
  ["an empty batch", "[]"],
  ["a result for another request", '{"jsonrpc":"2.0","id":999,"result":{"content":[]}}'],
];

// The link sends this error only after taking the request out of the set it is waiting on.
it.each(bodies)("fails a request whose JSON answer holds %s with its own error", async (_, body) => {
  const server = await serveRaw([{ name: "ping", inputSchema: { type: "object" } }], (message, response) => {
    if (message.method !== "tools/call") {
      return false;
    }
    response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "raw" }).end(body);
    return true;
  });
  const { client, ready } = mcpLink(new URL(server.url), undefined, () => undefined);
  try {
    await ready;
    const error = await client
      .callTool({ name: "ping", arguments: {} }, { signal: AbortSignal.timeout(2000) })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProtocolError);
    expect(endedWithoutResult(error as ProtocolError)).toBe(true);
  } finally {
    await client.close();
  }
});

// A redirect's body would otherwise be read, capped and cancelled as one response and its target as another.
it("fails a redirected request without asking where the redirect points", async () => {
  const server = await serveRaw([{ name: "ping", inputSchema: { type: "object" } }], (message, response, request) => {
    if (message.method !== "tools/call") {
      return false;
    }
    if (request.url === "/mcp") {
      response.writeHead(307, { location: "/other", "content-type": "application/json" });
    } else {
      response.writeHead(200, { "content-type": "application/json" });
    }
    response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { content: [] } }));
    return true;
  });
  const { client, ready } = mcpLink(new URL(server.url), undefined, () => undefined);
  try {
    await ready;
    const call = client.callTool({ name: "ping", arguments: {} }, { signal: AbortSignal.timeout(2000) });
    await expect(call).rejects.toThrow();
    expect(server.received.map(({ url }) => url)).not.toContain("/other");
  } finally {
    await client.close();
  }
});

it("fails a redirected notification without asking where the redirect points", async () => {
  const server = await serveRaw([], (message, response) => {
    if (message.method !== "notifications/initialized") {
      return false;
    }
    response.writeHead(307, { location: "/other" }).end();
    return true;
  });
  await expect(mcpLink(new URL(server.url), undefined, () => undefined).ready).rejects.toThrow();
  expect(server.received.map(({ url }) => url)).not.toContain("/other");
});

it("closes only once its network client has", async () => {
  const networkClosed = Promise.withResolvers<undefined>();
  const actual = await vi.importActual<typeof import("../../src/http/fetch.js")>("../../src/http/fetch.js");
  vi.mocked(mcpFetch).mockImplementationOnce((...given) => {
    const network = actual.mcpFetch(...given);
    return { ...network, close: () => network.close().then(() => networkClosed.promise) };
  });
  const { url } = await serveRaw([], () => false);
  const { ready, close } = mcpLink(new URL(url), undefined, () => undefined);
  await ready;
  let closed = false;
  const closing = close().then(() => {
    closed = true;
  });
  await delay(50);
  expect(closed).toBe(false);
  networkClosed.resolve(undefined);
  await closing;
});
