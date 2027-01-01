import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { getEventListeners, once } from "node:events";
import { ClientRequest } from "node:http";
import type { Socket } from "node:net";
import { setImmediate, setTimeout as delay } from "node:timers/promises";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { guarding, requestSender, UnansweredError, type HandedRequest } from "@quasit/connections";

import { ok, servePeer } from "../support/peer.js";
import { trustTestServers, type Scheme } from "../support/server.js";

const post = (signal: AbortSignal = AbortSignal.timeout(5000)) => ({
  method: "POST",
  headers: new Headers(),
  body: "late parcel",
  signal,
});

const noHandOff = () => undefined;

/** Spy on the end of every request, and tell how many bytes its socket had written before and after it. */
function countingWrites() {
  const counts: [number, number][] = [];
  const end = Reflect.get(ClientRequest.prototype, "end") as (...given: unknown[]) => unknown;
  const spy = vi.spyOn(ClientRequest.prototype, "end").mockImplementation(function (this: ClientRequest, ...given) {
    const before = this.socket?.bytesWritten ?? 0;
    Reflect.apply(end, this, given);
    counts.push([before, this.socket?.bytesWritten ?? 0]);
    return this;
  });
  onTestFinished(() => {
    spy.mockRestore();
  });
  return counts;
}

/**
 * A sender with one socket for each origin, whose next request waits at its host's check. It waits there on a new
 * connection, or on the one that a request before it, for which it stood in the queue, has used.
 */
async function waitingAtCheck(scheme: Scheme, isReused: boolean) {
  trustTestServers();
  const peer = await servePeer(scheme, socket => socket.write(ok));
  const { send, close } = requestSender(1);
  const controller = new AbortController();
  const asked = Promise.withResolvers<undefined>();
  const answer = Promise.withResolvers<undefined>();
  const check = vi.fn(() => {
    asked.resolve(undefined);
    return answer.promise;
  });
  const handOff = vi.fn(noHandOff);
  const first = isReused ? send(peer.url("/first"), post()).then(response => response.text()) : undefined;
  const outcome = send(peer.url("/guarded"), post(controller.signal), handOff, check).then(
    response => response.text(),
    (error: unknown) => error,
  );
  await first;
  await asked.promise;
  // The client can have its connection before the server does.
  await vi.waitFor(() => {
    expect(peer.sockets).toHaveLength(1);
  }, 4000);
  const bytesBefore = peer.bytes();
  await delay(50);
  return { peer, send, close, controller, answer, check, handOff, outcome, bytesBefore };
}

const sockets: [string, Scheme, boolean][] = [
  ["a new connection over http", "http", false],
  ["a new connection over https", "https", false],
  ["the connection it queued for over http", "http", true],
  ["the connection it queued for over https", "https", true],
];

describe.each(sockets)("on %s", (_, scheme, isReused) => {
  const sentBefore = isReused ? 1 : 0;

  it("sends no byte while its host decides, and all of them in one turn after that", async () => {
    const writes = countingWrites();
    const { peer, close, controller, answer, handOff, outcome, bytesBefore } = await waitingAtCheck(scheme, isReused);
    expect(peer.parts).toHaveLength(sentBefore);
    expect(peer.bytes()).toBe(bytesBefore);
    expect(handOff).not.toHaveBeenCalled();
    answer.resolve(undefined);
    await expect(outcome).resolves.toBe("ok");
    await close();
    expect(getEventListeners(controller.signal, "abort")).toEqual([]);
    expect(handOff).toHaveBeenCalledOnce();
    expect(peer.sockets).toHaveLength(1);
    expect(peer.parts).toHaveLength(sentBefore + 1);
    expect(peer.parts.at(-1)).toMatch(/^POST \/guarded HTTP\/1\.1\r\n[^]*\r\n\r\nlate parcel$/);
    const [before, after] = writes.at(-1) ?? [0, 0];
    expect(after - before).toBeGreaterThan("late parcel".length);
  });

  it("sends no byte when its host refuses, and gives its connection up", async () => {
    const { peer, send, close, controller, answer, check, handOff, outcome } = await waitingAtCheck(scheme, isReused);
    const refusal = new Error("refused");
    answer.reject(refusal);
    await expect(outcome).resolves.toBe(refusal);
    expect(peer.parts).toHaveLength(sentBefore);
    expect(check).toHaveBeenCalledOnce();
    expect(handOff).not.toHaveBeenCalled();
    expect(getEventListeners(controller.signal, "abort")).toEqual([]);
    const next = await send(peer.url("/next"), post());
    await expect(next.text()).resolves.toBe("ok");
    await close();
    expect(peer.parts).toHaveLength(sentBefore + 1);
    expect(peer.parts.at(-1)).toContain("POST /next ");
    expect(peer.sockets).toHaveLength(2);
  });

  it.each([
    ["while its host decides", false],
    ["in the turn in which its host allows it", true],
  ])("sends no byte when it is aborted %s", async (_, isAllowed) => {
    const { peer, close, controller, answer, handOff, outcome } = await waitingAtCheck(scheme, isReused);
    const reason = new Error("stopped");
    if (isAllowed) {
      answer.resolve(undefined);
    }
    controller.abort(reason);
    await expect(outcome).resolves.toBe(reason);
    answer.resolve(undefined);
    await close();
    expect(handOff).not.toHaveBeenCalled();
    expect(peer.parts).toHaveLength(sentBefore);
    expect(getEventListeners(controller.signal, "abort")).toEqual([]);
  });

  it.each([
    ["closes the connection", ""],
    ["speaks before it was asked", ok],
    ["begins to speak before it was asked", ok.slice(0, 12)],
  ])("sends no byte when the server %s while its host decides", async (_, spoken) => {
    const { peer, close, controller, answer, handOff, outcome } = await waitingAtCheck(scheme, isReused);
    if (spoken) {
      peer.sockets.at(-1)?.write(spoken);
    } else {
      peer.sockets.at(-1)?.end();
    }
    await expect(outcome).resolves.toMatchObject({ message: expect.stringMatching(/before the request$/) as string });
    answer.resolve(undefined);
    await close();
    expect(handOff).not.toHaveBeenCalled();
    expect(peer.sockets).toHaveLength(1);
    expect(peer.parts).toHaveLength(sentBefore);
    expect(getEventListeners(controller.signal, "abort")).toEqual([]);
  });

  it("sends no byte when its host throws or aborts as it is handed over", async () => {
    for (const isThrown of [true, false]) {
      const { peer, close, controller, answer, handOff, outcome } = await waitingAtCheck(scheme, isReused);
      const reason = new Error("refused");
      handOff.mockImplementation(() => {
        if (isThrown) {
          throw reason;
        }
        controller.abort(reason);
      });
      answer.resolve(undefined);
      await expect(outcome).resolves.toBe(reason);
      await close();
      expect(peer.parts).toHaveLength(sentBefore);
      expect(getEventListeners(controller.signal, "abort")).toEqual([]);
    }
  });
});

/** The sockets that the client opens until the test finishes. */
function openedSockets() {
  const made: Socket[] = [];
  const noteSocket = (message: unknown) => {
    made.push((message as { socket: Socket }).socket);
  };
  subscribe("net.client.socket", noteSocket);
  onTestFinished(() => void unsubscribe("net.client.socket", noteSocket));
  return made;
}

it("closes a connection that nobody used for four seconds", async () => {
  const peer = await servePeer("http", socket => socket.write(ok));
  const made = openedSockets();
  const { send, close } = requestSender();
  await (await send(peer.url(), post())).text();
  expect(made[0]?.timeout).toBe(4000);
  // What Node does once that time is over.
  made[0]?.emit("timeout");
  expect(made[0]?.destroyed).toBe(true);
  await (await send(peer.url(), post())).text();
  await close();
  expect(peer.sockets).toHaveLength(2);
});

it("sends no byte on a connection that was lost as it was handed over", async () => {
  const peer = await servePeer("http", socket => socket.write(ok));
  const made = openedSockets();
  const { send, close } = requestSender();
  const outcome = await send(peer.url(), post(), () => void made[0]?.destroy()).catch((error: unknown) => error);
  await close();
  expect(outcome).not.toBeInstanceOf(UnansweredError);
  expect(outcome).toMatchObject({ message: "The connection was lost before the request" });
  expect(made).toHaveLength(1);
  expect(peer.parts).toEqual([]);
});

it("lets nothing run between the handover and the first byte", async () => {
  const peer = await servePeer("http", socket => socket.write(ok));
  const writes = countingWrites();
  const written: number[] = [];
  const { send, close } = requestSender();
  const response = await send(peer.url(), post(), () => {
    expect(writes).toHaveLength(0);
    queueMicrotask(() => written.push(writes.length));
  });
  await response.text();
  await close();
  expect(written).toEqual([1]);
});

it("leaves no connection that it did not see being made to the next request", async () => {
  trustTestServers();
  const peer = await servePeer("https", socket => socket.write(ok));
  const { send, close } = requestSender();
  const controller = new AbortController();
  const aborted = send(peer.url("/aborted"), post(controller.signal));
  // In the turn that began the request, before it is told of its socket.
  controller.abort(new Error("stopped"));
  await expect(aborted).rejects.toThrow("stopped");
  await delay(50);
  const next = await send(peer.url("/next"), post());
  await expect(next.text()).resolves.toBe("ok");
  await close();
  expect(peer.parts.map(part => part.split(" ")[1])).toEqual(["/next"]);
});

it("does not start a request that was aborted in the queue, and serves the one behind it", async () => {
  const reply = Promise.withResolvers<undefined>();
  const peer = await servePeer("http", socket => void reply.promise.then(() => socket.write(ok)));
  const { send, close } = requestSender(1);
  const first = send(peer.url("/first"), post()).then(response => response.text());
  const controller = new AbortController();
  const check = vi.fn(() => Promise.resolve());
  const handOff = vi.fn(noHandOff);
  const aborted = send(peer.url("/aborted"), post(controller.signal), handOff, check);
  const last = send(peer.url("/last"), post()).then(response => response.text());
  controller.abort(new Error("stopped"));
  // It does not wait for the connection that it will never use.
  await expect(aborted).rejects.toThrow("stopped");
  reply.resolve(undefined);
  await expect(Promise.all([first, last])).resolves.toEqual(["ok", "ok"]);
  await close();
  expect(check).not.toHaveBeenCalled();
  expect(handOff).not.toHaveBeenCalled();
  expect(peer.parts.map(part => part.split(" ")[1])).toEqual(["/first", "/last"]);
});

it("gives both callbacks of a request its own object in its own context, and refuses it alone", async () => {
  const peer = await servePeer("http", socket => socket.write(ok));
  const { send, close } = requestSender(1);
  const calls = new AsyncLocalStorage<string>();
  const checked = new Map<HandedRequest, string | undefined>();
  const handed = new Map<HandedRequest, string | undefined>();
  const guard = guarding("tickets-api", {
    check: async request => {
      checked.set(request, calls.getStore());
      await setImmediate();
      if (calls.getStore() === "refused") {
        throw new Error("refused");
      }
    },
    handOff: request => void handed.set(request, calls.getStore()),
  });
  const { signal } = new AbortController();
  const call = (name: string) =>
    calls.run(name, async () => {
      const { handOff, check } = guard?.("POST") ?? {};
      const response = await send(peer.url("/" + name), post(signal), handOff, check);
      return response.text();
    });
  const outcomes = await Promise.allSettled(["first", "refused", "last"].map(call));
  await close();
  expect(outcomes.map(({ status }) => status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
  expect([...checked.values()]).toEqual(["first", "refused", "last"]);
  const objects = [...checked.keys()];
  expect(objects).toEqual(objects.map(() => ({ connection: "tickets-api", method: "POST" })));
  // By identity, as a host would pair them.
  expect([...handed]).toEqual([...checked].filter(([, name]) => name !== "refused"));
  expect([...handed.keys()].every(request => checked.get(request) === handed.get(request))).toBe(true);
  // The refused one gave its connection up, and the last one took another.
  expect(peer.sockets).toHaveLength(2);
  expect(peer.parts).toHaveLength(2);
});

it("closes only once a request that waits for its host has ended", async () => {
  const { peer, close, answer, outcome } = await waitingAtCheck("http", false);
  let isClosed = false;
  const closing = close().then(() => {
    isClosed = true;
  });
  await delay(20);
  expect(isClosed).toBe(false);
  answer.resolve(undefined);
  await expect(outcome).resolves.toBe("ok");
  await closing;
  const [socket] = peer.sockets;
  if (socket && !socket.closed) {
    await once(socket, "close", { signal: AbortSignal.timeout(2000) });
  }
});
