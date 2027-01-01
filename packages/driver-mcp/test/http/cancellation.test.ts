import { expect, it, vi } from "vitest";

import { mcpFetch } from "../../src/http/fetch.js";
import { serve } from "../server.js";

function post(message: object, signal?: AbortSignal): RequestInit {
  return { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", ...message }), ...(signal && { signal }) };
}

const call = { id: 1, method: "tools/call", params: { name: "write" } };
const cancellation = (requestId: unknown) => post({ method: "notifications/cancelled", params: { requestId } });

/** A server that holds each request open, or answers it if `answers`, and a guarded session with it. */
async function calling(answers = false) {
  const server = await serve((_, response) => {
    const { id } = JSON.parse(server.received.at(-1)?.body ?? "{}") as { id?: number };
    if (id === undefined) {
      response.writeHead(202).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    if (answers) {
      response.end('{"jsonrpc":"2.0","id":1,"result":{}}');
    } else {
      response.write(" ");
    }
  });
  const check = vi.fn(() => Promise.resolve());
  const url = server.origin + "/mcp";
  const session = () =>
    mcpFetch(new URL(url), undefined, method => ({ check, handOff: () => void handed.push(method) }));
  const handed: string[] = [];
  const sent = () => server.received.map(({ body }) => (JSON.parse(body) as { method: string }).method);
  return { ...session(), session, url, handed, check, sent };
}

/** Every notification is taken, whether it is sent or not. */
async function cancel(fetch: ReturnType<typeof mcpFetch>["fetch"], url: string, id: unknown) {
  const response = await fetch(url, cancellation(id));
  expect(response.status).toBe(202);
}

it("tells the server once of a call that was written, and asks no host", async () => {
  const { fetch, pending, close, url, handed, check, sent } = await calling();
  await fetch(url, post(call));
  await cancel(fetch, url, 1);
  await cancel(fetch, url, 1);
  await close();
  expect(sent()).toEqual(["tools/call", "notifications/cancelled"]);
  expect(handed).toEqual(["tools/call"]);
  expect(check).toHaveBeenCalledOnce();
  expect(pending()).toBe(0);
});

it("tells the server of a call that its own signal ended before", async () => {
  const { fetch, close, url, sent } = await calling();
  const controller = new AbortController();
  const response = await fetch(url, post(call, controller.signal));
  controller.abort();
  await expect(response.text()).rejects.toThrow();
  await cancel(fetch, url, 1);
  await close();
  expect(sent()).toEqual(["tools/call", "notifications/cancelled"]);
});

it("sends no cancellation for the call of another session", async () => {
  const { fetch, close, session, url, sent } = await calling();
  await fetch(url, post(call));
  const another = session();
  await cancel(another.fetch, url, 1);
  await another.close();
  expect(sent()).toEqual(["tools/call"]);
  await cancel(fetch, url, 1);
  await close();
  expect(sent()).toEqual(["tools/call", "notifications/cancelled"]);
});

it("sends no cancellation for an ID that it does not know", async () => {
  const { fetch, close, url, sent } = await calling();
  const response = await fetch(url, post(call));
  for (const id of [2, "1", null, undefined]) {
    await cancel(fetch, url, id);
  }
  await response.body?.cancel();
  await close();
  expect(sent()).toEqual(["tools/call"]);
});

it("sends no cancellation for a call that was not written", async () => {
  const { fetch, close, url, handed, check, sent } = await calling();
  check.mockReturnValue(new Promise(() => undefined));
  const waiting = fetch(url, post(call));
  await vi.waitFor(() => {
    expect(check).toHaveBeenCalled();
  }, 4000);
  await cancel(fetch, url, 1);
  await expect(waiting).rejects.toThrow();
  await close();
  expect(handed).toEqual([]);
  expect(sent()).toEqual([]);
});

it("sends no cancellation for a call that has ended", async () => {
  const { fetch, close, url, sent } = await calling(true);
  const response = await fetch(url, post(call));
  await response.text();
  await cancel(fetch, url, 1);
  await close();
  expect(sent()).toEqual(["tools/call"]);
});

it("sends no cancellation for a call whose result has settled it", async () => {
  const { fetch, settle, close, url, sent } = await calling();
  await fetch(url, post(call));
  settle(1);
  await cancel(fetch, url, 1);
  await close();
  expect(sent()).toEqual(["tools/call"]);
});

it.each([
  ["a cancellation for a listing", "tools/list", ["tools/list", "notifications/cancelled"]],
  ["no cancellation for the handshake", "initialize", ["initialize"]],
])("sends %s", async (_, method, expected) => {
  const { fetch, close, url, sent } = await calling();
  await fetch(url, post({ id: 1, method }));
  await cancel(fetch, url, 1);
  await close();
  expect(sent()).toEqual(expected);
});
