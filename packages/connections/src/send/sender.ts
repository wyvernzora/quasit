import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import { urlToHttpOptions } from "node:url";

import { Exchange } from "./exchange.js";
import type { RequestGuard } from "./guard.js";

export interface OutgoingRequest {
  readonly method: string;
  readonly headers: Headers;
  readonly body?: string | Uint8Array;
  /** Ends the request, and the reading of its response, whenever it aborts. */
  readonly signal: AbortSignal;
  /** Called once the request has no connection any more, however it ended. A request that `send` refuses never had one. */
  readonly onEnd?: (() => void) | undefined;
}

export interface Sender {
  /**
   * Send one request and answer its response once the headers have arrived. Nothing sends it again, whatever its
   * method and whatever the server answers or does to the connection. A redirect is a response like any other. The
   * body arrives as it is read, decoded, and fails when it breaks off before the end its framing declares.
   *
   * Once the connection is ready this waits for `check`, and right before the first byte `handOff` runs. If either
   * refuses, nothing is sent and this rejects with the same. It rejects with an `UnansweredError` if the request was
   * written, and with no other error then.
   */
  readonly send: (
    url: URL,
    request: OutgoingRequest,
    handOff?: RequestGuard["handOff"],
    check?: RequestGuard["check"],
  ) => Promise<Response>;
  /** Resolves once every request sent has ended, so nothing is left to send. A later one is refused. */
  readonly close: () => Promise<void>;
}

/** What a server expects of a client that names nothing of its own. */
const defaultHeaders = { accept: "*/*", "accept-encoding": "gzip", "user-agent": "node" };

/** Shorter than servers commonly keep an idle connection, so that few requests meet one that is just being closed. */
const idleTimeoutMs = 4000;

/**
 * A client over `node:http` and `node:https`, whose connections are its own, opened when they are first needed. It can
 * wait for its host between the moment a request has its connection and the first byte. It is not Node's `fetch`, which
 * sends a request again when it is answered with 421.
 */
export function requestSender(socketsPerOrigin = Infinity): Sender {
  const settings = { keepAlive: true, timeout: idleTimeoutMs, maxSockets: socketsPerOrigin };
  const http = new HttpAgent(settings);
  const https = new HttpsAgent(settings);
  const underWay = new Set<Promise<unknown>>();
  let closed: Promise<void> | undefined;
  const end = async () => {
    await Promise.all(underWay);
    http.destroy();
    https.destroy();
  };
  return {
    send: async (url, { method, headers, body, signal, onEnd }, handOff, check) => {
      if (closed) {
        throw new Error("The sender is closed");
      }
      signal.throwIfAborted();
      // As bytes, since Node would encode the headers as it does a body that is text.
      const bytes = body === undefined ? undefined : Buffer.from(body);
      const agent = url.protocol === "https:" ? https : http;
      const options = {
        ...urlToHttpOptions(url),
        auth: null,
        method,
        headers: headersToSend(url, headers, bytes),
        agent,
      };
      const exchange = new Exchange(options, { body: bytes, signal, handOff, check });
      const { ended } = exchange;
      underWay.add(ended);
      void ended.then(() => {
        underWay.delete(ended);
        onEnd?.();
      });
      return exchange.answer();
    },
    close: () => (closed ??= end()),
  };
}

/** Node sends the headers of a request with the first at once, before any check, and fails one with the second too late. */
const refusedHeaders = ["expect", "trailer"];

/** The `host` is that of the URL, since Node also asks a TLS server for the one that it is given here. */
function headersToSend({ host }: URL, given: Headers, body: Buffer | undefined) {
  const headers = new Headers(defaultHeaders);
  given.forEach((value, name) => {
    headers.set(name, value);
  });
  const refused = refusedHeaders.find(name => headers.has(name));
  if (refused) {
    throw new Error(`A request cannot have the header ${refused}`);
  }
  headers.delete("host");
  if (body !== undefined) {
    // Node sends the body of a DELETE or an OPTIONS without saying how long it is.
    headers.set("content-length", String(body.length));
  }
  // This keeps a header named `__proto__`, which an object literal or an assignment would lose.
  return Object.fromEntries([["host", host], ...headers]);
}
