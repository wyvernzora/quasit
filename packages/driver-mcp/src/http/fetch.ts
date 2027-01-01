import { DEFAULT_REQUEST_TIMEOUT_MSEC, type FetchLike } from "@modelcontextprotocol/client";

import {
  requestSender,
  waitingSender,
  type Credential,
  type GuardRequest,
  type OutgoingRequest,
  type WaitingSender,
} from "@quasit/connections";

import { CancellableRequests, cancelledMethod } from "./cancellation.js";
import { trackedResponse, trackRequest } from "./tracking.js";

/** A session that closes waits for its cancellations, so a server that does not answer one holds it no longer. */
const cancellationTimeoutMs = 5000;

interface Message {
  id?: unknown;
  method?: unknown;
  params?: { requestId?: unknown };
}

/**
 * The fetch the SDK transport uses, over a client that sends each request once. It attaches the credential only to
 * requests for the configured origin.
 * Neither the client nor the SDK follows a redirect: one fails its exchange, whatever it points at.
 * Every GET is answered locally with 405, as a server without one would answer: the connection opens no
 * standalone stream and does not resume a response stream.
 * A message that is not a request waits at most the SDK's request timeout for its response headers.
 * A request answered with 202 fails, since that answer carries no result.
 * Each request's response is tracked by its JSON-RPC ID until it ends. `settle(id)` ends it once its result
 * has arrived, so a server that holds the stream open holds nothing. A cancelled request's response ends too.
 * `pending()` counts the responses still tracked. `answeredJson(id)` says, once, whether a request got a
 * JSON response, which the SDK has read in full by the time its `send` resolves.
 * `guardMessage` makes the guard of each message from its JSON-RPC method, or from "response" for an answer to the
 * server. A request without a message, such as the one that ends a session, goes by its HTTP method.
 * `cancel(id)` ends a request at once, as the cancellation does that the SDK sends for it some time later.
 * A cancellation has no guard, since it begins nothing and the host may have stopped the request itself. It is sent
 * once, for a request of this session that was written and has not ended, except `initialize`. Any other is taken
 * from the SDK and not sent. The end of the session does not end it, only its answer or five seconds do.
 * `close()` resolves once every request has ended, so it waits for whatever the SDK has not aborted by then.
 */
export function mcpFetch(endpoint: URL, auth: Credential | undefined, guardMessage?: GuardRequest) {
  const sender: WaitingSender = guardMessage ? waitingSender() : requestSender();
  const session: Session = {
    sender,
    guardMessage,
    tracked: new Map(),
    answeredAsJson: new Set(),
    cancellable: new CancellableRequests(),
  };
  const { tracked, answeredAsJson, cancellable } = session;
  const settle = (id: unknown) => {
    cancellable.hasEnded(id);
    tracked.get(id)?.();
  };
  const cancel = (id: unknown) => {
    cancellable.cancel(id);
    tracked.get(id)?.();
  };
  const fetcher: FetchLike = async (input, init = {}) => {
    if (init.method === "GET") {
      return new Response(null, { status: 405 });
    }
    const url = new URL(input);
    const outgoing = unsignalled(init, credentialed(init.headers, url, endpoint, auth));
    const message = messageOf(outgoing);
    if (message.method === cancelledMethod) {
      cancel(message.cancelled);
      if (!cancellable.tell(message.cancelled)) {
        return new Response(null, { status: 202 });
      }
      // Without the SDK's signal, which aborts as the session closes.
      return headersOnly(signal => sender.send(url, { ...outgoing, signal }), cancellationTimeoutMs);
    }
    const send: Send = signal => sendGuarded(session, message, url, { ...outgoing, signal });
    return message.id === undefined
      ? headersOnly(send, DEFAULT_REQUEST_TIMEOUT_MSEC, init.signal)
      : sendRequest(session, message, send, init.signal);
  };
  const answeredJson = (id: unknown) => answeredAsJson.delete(id);
  return { fetch: fetcher, settle, cancel, pending: () => tracked.size, answeredJson, close: sender.close };
}

/** What one SDK client has under way. */
interface Session {
  readonly sender: WaitingSender;
  readonly guardMessage: GuardRequest | undefined;
  readonly tracked: Map<unknown, () => void>;
  readonly answeredAsJson: Set<unknown>;
  readonly cancellable: CancellableRequests;
}

function sendGuarded(
  { sender, guardMessage, cancellable }: Session,
  message: Sent,
  url: URL,
  request: OutgoingRequest,
) {
  const guard = guardMessage?.(message.method);
  const handOff = (): undefined => {
    guard?.handOff?.();
    // The client sends nothing if the signal was aborted in the hand-over, and everything otherwise.
    if (isCancellable(message) && !request.signal.aborted) {
      cancellable.wasWritten(message.id);
    }
  };
  return sender.send(url, request, handOff, guard?.check);
}

/** A client must not cancel its `initialize`, and only a request can be cancelled. */
function isCancellable({ method, id }: Sent) {
  return id !== undefined && method !== "initialize";
}

async function sendRequest(session: Session, { id }: Sent, send: Send, given: RequestInit["signal"]) {
  const { tracked, cancellable, answeredAsJson } = session;
  const request = trackRequest(tracked, id, given, () => {
    if (given?.aborted) {
      cancellable.cancel(id);
    } else {
      cancellable.hasEnded(id);
    }
  });
  let response: Response;
  try {
    response = unredirected(await send(request.signal));
  } catch (error) {
    request.release();
    throw error;
  }
  return trackedResponse(response, request, answeredAsJson);
}

type Send = (signal: AbortSignal) => Promise<Response>;

type Unsignalled = Omit<OutgoingRequest, "signal">;

/** What the SDK asks to send. Its only bodies are JSON texts. */
function unsignalled({ method = "GET", body }: RequestInit, headers: Headers): Unsignalled {
  return typeof body === "string" ? { method, headers, body } : { method, headers };
}

interface Sent {
  readonly method: string;
  readonly id?: unknown;
  /** The request that a cancellation names. */
  readonly cancelled?: unknown;
}

/** What is sent: an answer to the server has no method of its own, and only a request has an `id` here. */
function messageOf({ method: httpMethod, body }: Unsignalled): Sent {
  if (body === undefined) {
    return { method: httpMethod };
  }
  const message = jsonRpcMessage(body);
  if (typeof message?.method !== "string") {
    return { method: "response" };
  }
  const { method, id, params } = message;
  return { method, id, cancelled: method === cancelledMethod ? params?.requestId : undefined };
}

function jsonRpcMessage(body: string): Message | undefined {
  const message: unknown = JSON.parse(body);
  return typeof message === "object" && message !== null && !Array.isArray(message) ? message : undefined;
}

function credentialed(given: RequestInit["headers"], url: URL, endpoint: URL, auth: Credential | undefined) {
  const headers = new Headers(given);
  if (auth && url.origin === endpoint.origin) {
    headers.set(auth.header, auth.secret);
  }
  return headers;
}

/** A redirect fails its exchange, so no request spans more than one response. */
function unredirected(response: Response) {
  if (response.status < 300 || response.status > 399) {
    return response;
  }
  response.body?.cancel().catch(() => undefined);
  throw new Error("Redirect not followed");
}

/** An exchange that carries no request needs only its status and headers, so its body is never read. */
async function headersOnly(send: Send, limitMs: number, given?: RequestInit["signal"]) {
  const deadline = new AbortController();
  const timer = setTimeout(() => {
    deadline.abort(new Error("No response headers"));
  }, limitMs);
  const signal = given ? AbortSignal.any([given, deadline.signal]) : deadline.signal;
  try {
    const response = unredirected(await send(signal));
    response.body?.cancel().catch(() => undefined);
    const { status, statusText, headers } = response;
    return new Response(null, { status, statusText, headers });
  } finally {
    clearTimeout(timer);
  }
}
