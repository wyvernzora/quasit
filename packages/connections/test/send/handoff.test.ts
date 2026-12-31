import { AsyncLocalStorage } from "node:async_hooks";
import { getEventListeners } from "node:events";

import type { Dispatcher } from "undici";
import { expect, it, vi } from "vitest";

import { requestSender } from "@quasit/connections";

import { handingOff } from "../../src/send/handoff.js";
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

it("sends nothing when the handoff throws and keeps the connection for the next request", async () => {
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
  expect(opened()).toBe(1);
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

it("hands a request over in the context of its call, whatever makes the connection ready", () => {
  const calls = new AsyncLocalStorage<string>();
  const seen: unknown[] = [];
  let start = (): void => undefined;
  const dispatch: Dispatcher.Dispatch = (_, handler) => {
    start = () => handler.onRequestStart?.({ aborted: false } as Dispatcher.DispatchController, undefined);
    return true;
  };
  calls.run("sender", () => {
    handingOff(() => void seen.push(calls.getStore()))(dispatch)({ path: "/", method: "GET" }, {});
  });
  calls.run("another", () => {
    start();
  });
  expect(seen).toEqual(["sender"]);
});
