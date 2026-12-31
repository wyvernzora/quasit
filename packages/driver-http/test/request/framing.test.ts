import { once } from "node:events";
import type { Socket } from "node:net";

import { expect, it } from "vitest";

import { connectHttp, serve } from "../support/server.js";

const failed = new Error("Response failed for tickets-api/request");

/** Call a server that answers with `bytes` and then closes the connection, or leaves it open for the client to close. */
async function calling(bytes: string, { method = "GET", ends = true } = {}) {
  const { server, received, origin } = await serve((_, { socket }) => {
    socket?.write(bytes);
    if (ends) {
      socket?.end();
    }
  });
  const accepted = once(server, "connection") as Promise<[Socket]>;
  const { tool, close } = await connectHttp(origin);
  const signal = AbortSignal.timeout(2000);
  const outcome = await tool.execute({ method, path: "/" }, signal).catch((error: unknown) => error);
  const waited = signal.aborted;
  await close();
  const [socket] = await accepted;
  return { outcome, sent: received.length, waited, socket };
}

it.each([
  ["text", "HTTP/1.1 200 OK\r\n\r\nLate parc"],
  ["JSON that parses", "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n12"],
  ["a 421", "HTTP/1.1 421 Misdirected Request\r\n\r\nmisdirected"],
  ["nothing", "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n"],
  ["an HTTP/1.0 answer", "HTTP/1.0 200 OK\r\n\r\nok"],
  ["an encoded transfer without chunks", "HTTP/1.1 200 OK\r\nTransfer-Encoding: gzip\r\n\r\nok"],
])("fails a call whose body of %s only the end of the connection ends", async (_, bytes) => {
  const { outcome, sent } = await calling(bytes);
  expect(outcome).toStrictEqual(failed);
  expect(sent).toBe(1);
});

it("lets go of a connection whose end it would have to wait for", async () => {
  const { outcome, waited, socket } = await calling("HTTP/1.1 200 OK\r\n\r\nLate parc", { ends: false });
  expect(waited).toBe(false);
  expect(outcome).toStrictEqual(failed);
  if (!socket.closed) {
    await once(socket, "close", { signal: AbortSignal.timeout(2000) });
  }
});

it.each([
  ["a length it does not reach", "HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\ntrue"],
  ["chunks without the last", "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\ntrue\r\n"],
])("fails a call whose body has %s", async (_, bytes) => {
  const { outcome, sent } = await calling(bytes);
  expect(outcome).toStrictEqual(failed);
  expect(sent).toBe(1);
});

it.each([
  ["a length", "GET", "200 OK\r\nContent-Length: 4\r\n\r\npong", { status: 200, text: "pong" }],
  [
    "chunks",
    "GET",
    "200 OK\r\nTransfer-Encoding: Chunked\r\n\r\n4\r\npong\r\n0\r\n\r\n",
    { status: 200, text: "pong" },
  ],
  ["a length of nothing", "POST", "201 Created\r\nContent-Length: 0\r\n\r\n", { status: 201, text: "" }],
  ["no body for a HEAD", "HEAD", "200 OK\r\n\r\n", { status: 200, text: "" }],
  ["no body for a HEAD that names a length", "HEAD", "200 OK\r\nContent-Length: 4\r\n\r\n", { status: 200, text: "" }],
  ["no body for a 204", "DELETE", "204 No Content\r\n\r\n", { status: 204, text: "" }],
  ["no body for a 304", "GET", "304 Not Modified\r\nContent-Length: 4\r\n\r\n", { status: 304, text: "" }],
])("takes an answer with %s", async (_, method, rest, expected) => {
  const { outcome } = await calling("HTTP/1.1 " + rest, { method });
  expect(outcome).toStrictEqual(expected);
});
