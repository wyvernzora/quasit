import { Agent, interceptors, type Dispatcher } from "undici";

import { handingOff } from "./handoff.js";
import { webResponse } from "./response.js";

export interface OutgoingRequest {
  readonly method: string;
  readonly headers: Headers;
  readonly body?: string;
  /** Ends the request, and the reading of its response, whenever it aborts. */
  readonly signal: AbortSignal;
}

export interface Sender {
  /**
   * Send one request and answer its response once the headers have arrived. Nothing sends it again, whatever its
   * method and whatever the server answers or does to the connection. A redirect is a response like any other. The
   * body arrives as it is read, decoded, and fails when it breaks off before the end its framing declares.
   * `handOff` runs once, when the connection is ready and before the first byte. If it throws, nothing is sent and
   * this rejects with what it threw.
   */
  readonly send: (url: URL, request: OutgoingRequest, handOff?: () => undefined) => Promise<Response>;
  /** Resolves once every request sent has ended, so nothing is left to send. A later one is refused. */
  readonly close: () => Promise<void>;
}

/** What a server expects of a client that names nothing of its own. */
const defaultHeaders = { accept: "*/*", "accept-encoding": "gzip", "user-agent": "node" };

/**
 * A client whose connections are its own, opened when they are first needed. It is undici's `request` and not `fetch`,
 * which sends a request again when it is answered with 421.
 */
export function requestSender(): Sender {
  // HTTP/1.1 only, since a request of an HTTP/2 session can be sent again. The signal is the only deadline.
  const agent = new Agent({ allowH2: false, headersTimeout: 0, bodyTimeout: 0 });
  const decoding = agent.compose(
    emptyUndecoded,
    interceptors.decompress({ skipErrorResponses: false, preserveHeaders: true }),
  );
  let closed: Promise<void> | undefined;
  return {
    send: async (url, { method, headers, body, signal }, handOff) => {
      const client = handOff ? decoding.compose(handingOff(handOff)) : decoding;
      const target = { origin: url.origin, path: url.pathname + url.search, method };
      const {
        statusCode,
        headers: received,
        body: content,
      } = await client.request({
        ...target,
        headers: headersToSend(headers),
        body: body ?? null,
        signal,
      });
      return webResponse(method, { status: statusCode, headers: pairs(received), body: content });
    },
    close: () => (closed ??= agent.close()),
  };
}

/** Without a `host`, since undici would also ask a TLS server for that name in place of the URL's. */
function headersToSend(given: Headers) {
  const headers = new Headers(defaultHeaders);
  // One at a time, since an object of them would lose a header named `__proto__`.
  given.forEach((value, name) => {
    headers.set(name, value);
  });
  headers.delete("host");
  return headers;
}

function pairs(headers: Dispatcher.ResponseData["headers"]) {
  return Object.entries(headers).flatMap(([name, values]) =>
    [values ?? []].flat().map(value => [name, value] as const),
  );
}

/** An empty body has nothing to decode, and the decoder would fail it as cut off. */
function emptyUndecoded(dispatch: Dispatcher.Dispatch): Dispatcher.Dispatch {
  return (options, handler) => {
    const start = handler.onResponseStart?.bind(handler);
    handler.onResponseStart = (controller, status, headers, message) => {
      const { "content-encoding": encoding, ...plain } = headers;
      const isEmpty = encoding !== undefined && headers["content-length"] === "0";
      start?.(controller, status, isEmpty ? plain : headers, message);
    };
    return dispatch(options, handler);
  };
}
