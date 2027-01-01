import { inspect } from "node:util";

import { expect, it } from "vitest";

import { requestSender } from "@quasit/connections";

import { ok, servePeer } from "../support/peer.js";
import { serve, trustTestServers, type Scheme } from "../support/server.js";

const given = "made-up-credential.invalid";

/** Send one request that is given a host of its own, and return its answer or its failure. */
async function sending(url: URL) {
  const { send, close } = requestSender();
  const request = { method: "GET", headers: new Headers({ host: given }), signal: AbortSignal.timeout(5000) };
  const outcome = await send(url, request).then(
    response => response.text(),
    (error: unknown) => error,
  );
  await close();
  return outcome;
}

it.each<Scheme>(["http", "https"])("names the host of the URL in a request over %s and no other", async scheme => {
  trustTestServers();
  const { received, url } = await serve(scheme, (_, response) => response.end("ok"));
  const outcome = await sending(url("/"));
  expect(inspect(outcome)).not.toContain(given);
  expect(outcome).toBe("ok");
  expect(received.map(({ headers }) => headers.host)).toEqual([url("/").host]);
  expect(JSON.stringify(received)).not.toContain(given);
});

it("asks a TLS server for the host of the URL and no other", async () => {
  trustTestServers();
  const { received, serverNames, url } = await serve("https", (_, response) => response.end("ok"));
  const outcome = await sending(new URL(`https://localhost:${url("/").port}`));
  expect(serverNames).toEqual(["localhost"]);
  // The certificate names only 127.0.0.1, so the client gives up with an error that quotes the name it asked for.
  expect(inspect(outcome)).toContain("localhost");
  expect(inspect(outcome)).not.toContain(given);
  expect(received).toEqual([]);
});

it.each(["Expect", "Trailer"])("opens no connection for a request with the header %s", async name => {
  const peer = await servePeer("http", socket => socket.write(ok));
  const { send, close } = requestSender();
  const headers = new Headers({ [name]: "made-up-credential" });
  const request = { method: "POST", headers, body: "late parcel", signal: AbortSignal.timeout(5000) };
  const undecided = new Promise<never>(() => undefined);
  const sending = send(peer.url(), request, undefined, () => undecided);
  await expect(sending).rejects.toThrow(new Error(`A request cannot have the header ${name.toLowerCase()}`));
  await close();
  expect(peer.sockets).toEqual([]);
});

it("sends a header whose name is that of an object's prototype", async () => {
  // The raw names, since Node's object of headers cannot hold this one.
  const names: string[] = [];
  const { url } = await serve("http", (request, response) => {
    names.push(...request.rawHeaders.filter((_, index) => index % 2 === 0));
    response.end("ok");
  });
  const { send, close } = requestSender();
  const headers = new Headers({ __PROTO__: "made-up-credential" });
  await send(url("/"), { method: "GET", headers, signal: AbortSignal.timeout(5000) });
  await close();
  expect(names).toContain("__proto__");
});
