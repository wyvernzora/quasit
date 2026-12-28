import type { ServerResponse } from "node:http";

import { expect, it } from "vitest";

import { mcpFetch } from "../../src/http/fetch.js";
import { secret, serve } from "../server.js";

function post(message: object, signal?: AbortSignal): RequestInit {
  const body = JSON.stringify({ jsonrpc: "2.0", ...message });
  return { method: "POST", headers: { "content-type": "application/json" }, body, ...(signal && { signal }) };
}

const call = (id: number) => ({ id, method: "tools/call", params: { name: "ping" } });

/** A server that starts each response and holds it open, so only the client can end it. */
async function holding() {
  const responses: ServerResponse[] = [];
  const server = await serve((_, response) => {
    responses.push(response);
    response.writeHead(200, { "content-type": "text/event-stream" }).write(": open\n\n");
  });
  const { fetch, pending } = mcpFetch(new URL(server.origin + "/mcp"), undefined);
  return { ...server, responses, fetch, pending, url: server.origin + "/mcp" };
}

it("forgets a request whose response its reader cancels", async () => {
  const { fetch, pending, url } = await holding();
  for (const id of [1, 2, 3]) {
    await (await fetch(url, post(call(id)))).body?.cancel();
  }
  expect(pending()).toBe(0);
});

it("forgets a request whose response its signal aborts", async () => {
  const { fetch, pending, url } = await holding();
  for (const id of [1, 2, 3]) {
    const controller = new AbortController();
    const response = await fetch(url, post(call(id), controller.signal));
    controller.abort();
    await expect(response.text()).rejects.toThrow();
  }
  expect(pending()).toBe(0);
});

it("forgets a request that the SDK cancels or whose response the server breaks off", async () => {
  const { fetch, pending, responses, url } = await holding();
  const cancelled = await fetch(url, post(call(1)));
  await (await fetch(url, post({ method: "notifications/cancelled", params: { requestId: 1 } }))).body?.cancel();
  // A cancelled request's response ends, whether it errors or closes.
  await cancelled.text().catch(() => undefined);
  const broken = await fetch(url, post(call(2)));
  responses.at(-1)?.destroy();
  await expect(broken.text()).rejects.toThrow();
  expect(pending()).toBe(0);
});

it("attaches the credential only to requests for the endpoint's origin", async () => {
  const endpoint = await serve();
  const other = await serve();
  const auth = { header: "X-Api-Key", secret };
  const { fetch } = mcpFetch(new URL(endpoint.origin + "/mcp"), auth);
  for (const origin of [endpoint.origin, other.origin]) {
    await (await fetch(origin + "/mcp", post(call(1)))).text();
  }
  expect(endpoint.received.map(request => request.headers["x-api-key"])).toEqual([secret]);
  expect(other.received.map(request => request.headers["x-api-key"])).toEqual([undefined]);
});
