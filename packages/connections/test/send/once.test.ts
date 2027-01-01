import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import { requestSender, type OutgoingRequest } from "@quasit/connections";

import { servePeer } from "../support/peer.js";
import { serve, trustTestServers, type Scheme } from "../support/server.js";

const post = (): OutgoingRequest => ({
  method: "POST",
  headers: new Headers({ "content-type": "application/json" }),
  body: '{"title":"Late parcel"}',
  signal: AbortSignal.timeout(5000),
});

const head = "HTTP/1.1 421 Misdirected Request\r\nContent-Length: 11\r\n\r\n";

const answers: [string, (response: ServerResponse) => unknown, string][] = [
  ["a whole 421", ({ socket }) => socket?.write(head + "misdirected"), "421 misdirected"],
  [
    "a 421 whose body comes after its headers",
    async ({ socket }) => {
      socket?.write(head);
      await delay(50);
      socket?.write("misdirected");
    },
    "421 misdirected",
  ],
  ["a 421 that breaks off", ({ socket }) => socket?.end(head + "misd"), "failed"],
  ["a redirect", response => response.writeHead(307, { location: "/elsewhere" }).end("moved"), "307 moved"],
  ["a closed connection", response => response.destroy(), "failed"],
];

describe.each<Scheme>(["http", "https"])("over %s", scheme => {
  it.each(answers)("sends a request once when it is answered with %s", async (_, respond, expected) => {
    trustTestServers();
    let connections = 0;
    const { server, received, url } = await serve(scheme, (request, response) => {
      if (request.url === "/refused") {
        respond(response);
      } else {
        response.end("ok");
      }
    });
    server.on("connection", () => connections++);
    const { send, close } = requestSender();
    const answered = async (path: string) => {
      const response = await send(url(path), post());
      return `${String(response.status)} ${await response.text()}`;
    };
    await expect(answered("/before")).resolves.toBe("200 ok");
    const answer = await answered("/refused").catch(() => "failed");
    expect(connections).toBe(1);
    await expect(answered("/after")).resolves.toBe("200 ok");
    // Nothing is left to send once this resolves, so what was received until then is all there is.
    await close();
    const body = '{"title":"Late parcel"}';
    expect(received.map(request => [request.method, request.url, request.body])).toEqual([
      ["POST", "/before", body],
      ["POST", "/refused", body],
      ["POST", "/after", body],
    ]);
    expect(answer).toBe(expected);
  });
});

it("sends a body of bytes as it is", async () => {
  const { server, url } = await serve("http", (_, response) => response.end());
  const arrived: Buffer[] = [];
  server.on("request", request => request.on("data", (chunk: Buffer) => arrived.push(chunk)));
  // No text has these bytes.
  const body = Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0);
  await requestSender().send(url("/"), { ...post(), body });
  expect(Buffer.concat(arrived)).toEqual(Buffer.from(body));
});

it("closes as often as it is asked and sends nothing afterwards", async () => {
  const { received, url } = await serve("http", (_, response) => response.end());
  const { send, close } = requestSender();
  await Promise.all([close(), close()]);
  await expect(send(url("/late"), post())).rejects.toThrow();
  expect(received).toEqual([]);
});

it("closes once a slow answer that was under way has arrived whole", async () => {
  const slow = Promise.withResolvers<ServerResponse>();
  const { received, url } = await serve("http", (_, response) => {
    response.writeHead(200).write("Late ");
    slow.resolve(response);
  });
  const { send, close } = requestSender();
  const response = await send(url("/slow"), post());
  const reading = response.text().catch(() => "broken off");
  let closed = false;
  const closing = close().then(() => {
    closed = true;
  });
  await delay(50);
  const closedEarly = closed;
  (await slow.promise).end("parcel");
  await expect(reading).resolves.toBe("Late parcel");
  expect(closedEarly).toBe(false);
  await closing;
  await expect(send(url("/late"), post())).rejects.toThrow();
  expect(received.map(request => request.url)).toEqual(["/slow"]);
});

it("closes though a server answered early and then took no more of a large body", async () => {
  const early = "HTTP/1.1 413 Content Too Large\r\nContent-Length: 9\r\n\r\ntoo large";
  const peer = await servePeer("http", socket => socket.pause().write(early));
  const { send, close } = requestSender();
  const response = await send(peer.url(), { ...post(), body: "x".repeat(16 * 1048576) });
  await expect(response.text()).resolves.toBe("too large");
  expect(await Promise.race([close().then(() => "closed"), delay(2000).then(() => "waiting")])).toBe("closed");
});
