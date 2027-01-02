import { once } from "node:events";
import { connect } from "node:net";
import { setTimeout } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";

import { savedListener } from "../../src/api/listener.js";
import { call } from "../support/call.js";

/** The global Request and Response before this file imports anything or any test starts a listener. */
const pristine = vi.hoisted(() => ({ Request: globalThis.Request, Response: globalThis.Response }));

/** Listen on a free port for an API that answers each request with its method, and open it unless told otherwise. */
async function listening({ isOpen = true } = {}) {
  const fetch = vi.fn((request: Request): Response | Promise<Response> => Response.json({ method: request.method }));
  const listener = savedListener(0, Promise.resolve({ fetch }));
  await listener.listen();
  onTestFinished(() => listener.close());
  if (isOpen) {
    listener.open();
  }
  return { listener, fetch, port: listener.port ?? 0 };
}

/** What the port answers to this text, until it ends the connection. */
async function answeredRaw(port: number, text: string) {
  const socket = connect(port, "127.0.0.1");
  socket.on("error", () => undefined);
  await once(socket, "connect");
  let received = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => (received += chunk));
  const ended = once(socket, "close");
  socket.end(text);
  await ended;
  const split = received.indexOf("\r\n\r\n");
  return { head: received.slice(0, split).toLowerCase(), body: received.slice(split + 4) };
}

test("every request is answered 503 until the listener is opened, but one for a foreign host 403", async () => {
  const { listener, fetch, port } = await listening({ isOpen: false });
  const asked = async () => {
    const answers = [await call(port, "GET", "/asked"), await call(port, "GET", "/ui/")];
    return answers.map(({ status }) => status);
  };
  const foreign = () => call(port, "GET", "/asked", undefined, { host: "quasit.example" });
  expect(await asked()).toEqual([503, 503]);
  expect(await foreign()).toMatchObject({ status: 403, json: { code: "forbidden" } });
  listener.open();
  expect(await asked()).toEqual([200, 200]);
  expect((await foreign()).status).toBe(403);
  expect(fetch).toHaveBeenCalledOnce();
});

test.each(["LOCALHOST:8080", "127.0.0.1:1", "[::1]:9"])("a Host of %j is served", async host => {
  const { port } = await listening();
  expect((await call(port, "GET", "/asked", undefined, { host })).status).toBe(200);
});

test.each([
  ["application/json", 200],
  ["Application/JSON; charset=utf-8", 200],
  ["application/json5", 415],
  ["text/plain", 415],
  ["", 415],
])("a POST of media type %j is answered %i", async (type, status) => {
  const { port } = await listening();
  expect((await call(port, "POST", "/asked", "{}", { "content-type": type })).status).toBe(status);
});

// Node refuses HTTP/1.1 without Host itself, with an empty chunked body. The others reach the adapter, which cannot
// build a URL without a host.
test.each([
  ["HTTP/1.1", "Host: local host\r\n", '{"code":"invalid"}'],
  ["HTTP/1.0", "", '{"code":"invalid"}'],
  ["HTTP/1.1", "", "0\r\n\r\n"],
])("a request of %s with the header %j never reaches the API and is answered 400", async (version, header, body) => {
  const { fetch, port } = await listening();
  const answer = await answeredRaw(port, `GET /asked ${version}\r\n${header}Connection: close\r\n\r\n`);
  expect(answer.head).toMatch(/^http\/1\.1 400 bad request/);
  expect(answer.body).toBe(body);
  expect(fetch).not.toHaveBeenCalled();
});

test("listening leaves the global Request and Response as they were", async () => {
  const { port } = await listening();
  expect((await call(port, "GET", "/asked")).status).toBe(200);
  expect({ Request: globalThis.Request, Response: globalThis.Response }).toEqual(pristine);
});

test("a close drops a request that is still being answered, and does not wait for it", async () => {
  const { listener, fetch, port } = await listening();
  fetch.mockReturnValue(new Promise(() => undefined));
  const asked = call(port, "GET", "/asked").catch((error: unknown) => error);
  await vi.waitFor(() => {
    expect(fetch).toHaveBeenCalledOnce();
  });
  const closed = listener.close().then(() => "closed");
  expect(await Promise.race([closed, setTimeout(2_000, "still open")])).toBe("closed");
  expect(await asked).toMatchObject({ code: "ECONNRESET" });
});

test("serves the built page at /ui/ with its headers, and redirects / to it", async () => {
  const { port } = await listening();
  const page = await call(port, "GET", "/ui/");
  expect(page.headers["content-type"]).toMatch(/^text\/html/);
  const script = /src="(\/ui\/assets\/[^"]+\.js)"/.exec(page.text)?.[1] ?? "no script";
  const asset = await call(port, "GET", script);
  expect(asset.headers["content-type"]).toMatch(/^text\/javascript/);
  for (const { status, headers } of [page, asset]) {
    expect([status, headers["cache-control"], headers["x-content-type-options"]]).toEqual([200, "no-store", "nosniff"]);
    expect(headers["content-security-policy"]).toBe("default-src 'self'; style-src 'self' 'unsafe-inline'");
  }
  for (const path of ["/", "/ui"]) {
    expect(await call(port, "GET", path)).toMatchObject({ status: 302, headers: { location: "/ui/" } });
  }
});
