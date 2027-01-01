import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import { urlToHttpOptions } from "node:url";

import { Exchange } from "./exchange.js";
import type { RequestGuard } from "./guard.js";
import type { OutgoingRequest, Sender } from "./sender.js";

/** What a server expects of a client that names nothing of its own. */
const defaultHeaders = { accept: "*/*", "accept-encoding": "gzip", "user-agent": "node" };

/** Shorter than servers commonly keep an idle connection, so that few requests meet one that is just being closed. */
const idleTimeoutMs = 4000;

export interface WaitingSender extends Sender {
  /**
   * Send one request as a `Sender` does, and wait for `check` once the connection is ready, before `handOff`. If it
   * rejects, nothing is sent and this rejects with the same. It rejects with an `UnansweredError` if the request was
   * written, and with no other error then.
   */
  readonly send: (
    url: URL,
    request: OutgoingRequest,
    handOff?: RequestGuard["handOff"],
    check?: RequestGuard["check"],
  ) => Promise<Response>;
}

/**
 * A client over `node:http` and `node:https`, whose connections are its own. It can wait for its host between the
 * moment a request has its connection and the first byte.
 */
export function waitingSender(socketsPerOrigin = Infinity): WaitingSender {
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
    send: async (url, { method, headers, body, signal }, handOff, check) => {
      if (closed) {
        throw new Error("The sender is closed");
      }
      signal.throwIfAborted();
      const agent = url.protocol === "https:" ? https : http;
      const options = {
        ...urlToHttpOptions(url),
        auth: null,
        method,
        headers: headersToSend(url, headers, body),
        agent,
      };
      const exchange = new Exchange(options, { body, signal, handOff, check });
      const { ended } = exchange;
      underWay.add(ended);
      void ended.then(() => underWay.delete(ended));
      return exchange.answer();
    },
    close: () => (closed ??= end()),
  };
}

/** The `host` is that of the URL, since Node also asks a TLS server for the one that it is given here. */
function headersToSend({ host }: URL, given: Headers, body: string | undefined) {
  const headers = new Headers(defaultHeaders);
  given.forEach((value, name) => {
    headers.set(name, value);
  });
  headers.delete("host");
  if (body !== undefined) {
    // Node sends the body of a DELETE or an OPTIONS without saying how long it is.
    headers.set("content-length", String(Buffer.byteLength(body)));
  }
  // This keeps a header named `__proto__`, which an object literal or an assignment would lose.
  return Object.fromEntries([["host", host], ...headers]);
}
