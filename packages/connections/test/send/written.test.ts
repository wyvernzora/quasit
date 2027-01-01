import { getEventListeners } from "node:events";
import type { Socket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { inspect } from "node:util";

import { afterEach, describe, expect, it, vi } from "vitest";

import { UnansweredError } from "../../src/send/failure.js";
import { waitingSender } from "../../src/send/waiting.js";
import { ok, servePeer } from "../support/peer.js";
import { serve, serveNoHandshake, trustTestServers, type Scheme } from "../support/server.js";

afterEach(() => {
  vi.useRealTimers();
});

const request = (signal: AbortSignal = AbortSignal.timeout(5000), method = "POST") => ({
  method,
  headers: new Headers({ authorization: "made-up-credential" }),
  body: "late parcel",
  signal,
});

const failureOf = (sending: Promise<unknown>) =>
  sending.then(
    () => "answered",
    (error: unknown) => error,
  );

describe.each<Scheme>(["http", "https"])("over %s", scheme => {
  it.each<[string, (socket: Socket) => unknown]>([
    ["closes the connection", socket => socket.end()],
    ["resets the connection", socket => socket.destroy()],
    ["answers something else than HTTP", socket => socket.write("SSH-2.0 made-up-credential\r\n\r\n")],
    ["breaks off within the headers", socket => socket.end("HTTP/1.1 200 OK\r\nContent-Le")],
    [
      "changes the protocol",
      socket => socket.write("HTTP/1.1 101 Switching\r\nUpgrade: x\r\nConnection: upgrade\r\n\r\n"),
    ],
    ["answers with a status that is none", socket => socket.write("HTTP/1.1 999 Odd\r\nContent-Length: 9\r\n\r\n")],
    [
      "encodes its answer too often",
      socket =>
        socket.write(`HTTP/1.1 200 OK\r\nContent-Encoding: ${"gzip, ".repeat(9)}gzip\r\nContent-Length: 9\r\n\r\n`),
    ],
  ])("says that a request was written when the server %s", async (_, reply) => {
    trustTestServers();
    const peer = await servePeer(scheme, reply);
    const { send, close } = waitingSender();
    const { signal } = new AbortController();
    const failure = await failureOf(send(peer.url(), request(signal)));
    expect(failure).toBeInstanceOf(UnansweredError);
    expect(inspect(failure, { depth: 9, showHidden: true })).not.toContain("made-up-credential");
    await close();
    expect(peer.parts).toHaveLength(1);
    expect(getEventListeners(signal, "abort")).toEqual([]);
  });

  it("says that a request was written when it is aborted before its answer", async () => {
    trustTestServers();
    const controller = new AbortController();
    const reason = new Error("stopped");
    const peer = await servePeer(scheme, () => {
      controller.abort(reason);
    });
    const { send, close } = waitingSender();
    const failure = await failureOf(send(peer.url(), request(controller.signal)));
    expect(failure).toBeInstanceOf(UnansweredError);
    expect(failure).toMatchObject({ message: "stopped" });
    await close();
  });
});

it("tells two requests that one signal aborts apart by whether they were written", async () => {
  const controller = new AbortController();
  const peer = await servePeer("http");
  const { send } = waitingSender();
  const written = failureOf(send(peer.url("/written"), request(controller.signal)));
  const waiting = failureOf(
    send(peer.url("/waiting"), request(controller.signal), undefined, () => new Promise(() => undefined)),
  );
  await vi.waitFor(() => {
    expect(peer.parts).toHaveLength(1);
  });
  await delay(20);
  const reason = new Error("stopped");
  controller.abort(reason);
  await expect(written).resolves.toBeInstanceOf(UnansweredError);
  await expect(waiting).resolves.toBe(reason);
});

it("gives up a connection that is not made in ten seconds, without a byte of the request", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { accepted, url } = await serveNoHandshake();
  const { send, close } = waitingSender();
  const { signal } = new AbortController();
  const failing = failureOf(send(url, request(signal)));
  const socket = await accepted;
  await vi.advanceTimersByTimeAsync(9999);
  expect(socket.destroyed).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  const failure = await failing;
  expect(failure).toMatchObject({ message: "The connection was not made in time" });
  expect(failure).not.toBeInstanceOf(UnansweredError);
  await close();
  expect(getEventListeners(signal, "abort")).toEqual([]);
});

it("does not call a request written whose connection is refused", async () => {
  const { send, close } = waitingSender();
  const peer = await servePeer("http");
  // Nothing listens on port 1 of the loopback.
  const failure = await failureOf(send(new URL("http://127.0.0.1:1"), request()));
  expect(failure).toMatchObject({ code: "ECONNREFUSED" });
  expect(failure).not.toBeInstanceOf(UnansweredError);
  await close();
  expect(peer.parts).toEqual([]);
});

it.each(["DELETE", "OPTIONS", "POST"])("says how long the body of a %s is", async method => {
  const { received, url } = await serve("http", (_, response) => response.end());
  const { send, close } = waitingSender();
  await send(url("/"), request(undefined, method));
  await close();
  expect(received).toMatchObject([{ method, body: "late parcel", headers: { "content-length": "11" } }]);
});

it("holds no connection for a body that has arrived and that nobody reads", async () => {
  const peer = await servePeer("http", socket => socket.write(ok));
  const { send, close } = waitingSender();
  const response = await send(peer.url(), request());
  await close();
  await expect(response.text()).resolves.toBe("ok");
});
