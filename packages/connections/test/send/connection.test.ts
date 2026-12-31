import { getEventListeners, once } from "node:events";
import { createSecureServer } from "node:http2";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

import { expect, it, onTestFinished } from "vitest";

import { requestSender } from "@quasit/connections";

import { identity, serve, serveNoHandshake, trustTestServers } from "../support/server.js";

const get = (signal = AbortSignal.timeout(5000)) => ({ method: "GET", headers: new Headers(), signal });

it("sends nothing to a server whose certificate it does not trust", async () => {
  const { received, url } = await serve("https", (_, response) => response.end());
  await expect(requestSender().send(url("/"), get())).rejects.toThrow("self-signed certificate");
  expect(received).toEqual([]);
});

it("speaks HTTP/1.1 to a server that offers HTTP/2 first", async () => {
  trustTestServers();
  const server = createSecureServer({ ...identity, allowHTTP1: true }, (request, response) => {
    response.end(request.httpVersion);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => void server.close());
  const { port } = server.address() as AddressInfo;
  const { send, close } = requestSender();
  const response = await send(new URL(`https://127.0.0.1:${String(port)}`), get());
  await expect(response.text()).resolves.toBe("1.1");
  await close();
});

it("gives up a request that is aborted while its connection is still being made", async () => {
  const { accepted, url } = await serveNoHandshake();
  const controller = new AbortController();
  const { send, close } = requestSender();
  const sending = send(url, get(controller.signal));
  const socket = await accepted;
  controller.abort(new Error("stopped"));
  await expect(sending).rejects.toThrow("stopped");
  await Promise.race([once(socket, "close"), delay(2000)]);
  expect(socket.destroyed).toBe(true);
  await close();
  expect(getEventListeners(controller.signal, "abort")).toEqual([]);
});

it.each([
  ["before the response", false],
  ["while the body arrives", true],
])("ends a request that is aborted %s and leaves the next one free", async (_, starts) => {
  const { url } = await serve("http", (request, response) => {
    if (request.url === "/next") {
      response.end("ok");
    } else if (starts) {
      response.writeHead(200).write("part");
    }
  });
  const { send, close } = requestSender();
  const controller = new AbortController();
  const reading = send(url("/"), get(controller.signal)).then(response => response.text());
  await delay(50);
  controller.abort(new Error("stopped"));
  await expect(reading).rejects.toThrow("stopped");
  const next = await send(url("/next"), get());
  await expect(next.text()).resolves.toBe("ok");
  await close();
  expect(getEventListeners(controller.signal, "abort")).toEqual([]);
});
