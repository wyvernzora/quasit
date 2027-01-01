import { getEventListeners } from "node:events";
import type { Socket } from "node:net";

import { expect, it, vi } from "vitest";

import { requestSender } from "@quasit/connections";

import { serve, serveNoHandshake, trustTestServers } from "../support/server.js";

const get = (signal = AbortSignal.timeout(5000)) => ({ method: "GET", headers: new Headers(), signal });

/** A server that counts its connections, and a sender to it. */
async function connecting() {
  trustTestServers();
  let connections = 0;
  const { server, received, url } = await serve("https", (_, response) => response.end("ok"));
  server.on("connection", () => connections++);
  return { received, url, opened: () => connections, ...requestSender() };
}

it("sends nothing when the handoff throws, and serves the next request over a connection of its own", async () => {
  const { received, url, opened, send, close } = await connecting();
  const { signal } = new AbortController();
  const refusal = new Error("refused");
  const refusing = vi.fn(() => {
    throw refusal;
  });
  await expect(send(url("/refused"), get(signal), refusing)).rejects.toBe(refusal);
  expect(refusing).toHaveBeenCalledOnce();
  expect(getEventListeners(signal, "abort")).toEqual([]);
  const response = await send(url("/next"), get());
  await expect(response.text()).resolves.toBe("ok");
  await close();
  expect(received.map(request => request.url)).toEqual(["/next"]);
  expect(opened()).toBe(2);
});

it("sends nothing when the signal aborts in the handoff", async () => {
  const { received, url, send, close } = await connecting();
  const controller = new AbortController();
  const sending = send(url("/"), get(controller.signal), () => {
    controller.abort(new Error("stopped"));
  });
  await expect(sending).rejects.toThrow("stopped");
  await close();
  expect(received).toEqual([]);
  expect(getEventListeners(controller.signal, "abort")).toEqual([]);
});

it("does not hand over a request that is aborted before its connection is made", async () => {
  const { accepted, url } = await serveNoHandshake();
  const { send, close } = requestSender();
  const controller = new AbortController();
  const handOff = vi.fn(() => undefined);
  const sending = send(url, get(controller.signal), handOff);
  await accepted;
  controller.abort(new Error("stopped"));
  await expect(sending).rejects.toThrow("stopped");
  await close();
  expect(handOff).not.toHaveBeenCalled();
});

it("tells of the end of a request only once the server has the end of its connection", async () => {
  const { server, url } = await serve("http", (_, response) => response.writeHead(200).write("part"));
  let isOpen = false;
  server.on("connection", (socket: Socket) => {
    isOpen = true;
    socket.on("close", () => (isOpen = false));
  });
  const ended = Promise.withResolvers<undefined>();
  let hasEnded = false;
  const onEnd = () => {
    hasEnded = true;
    ended.resolve(undefined);
  };
  const response = await requestSender().send(url("/"), { ...get(), onEnd });
  const reader = response.body?.getReader();
  await reader?.read();
  expect([isOpen, hasEnded]).toEqual([true, false]);
  await reader?.cancel();
  await ended.promise;
  await vi.waitFor(() => {
    expect(isOpen).toBe(false);
  });
});
