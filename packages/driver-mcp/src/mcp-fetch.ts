import { DEFAULT_REQUEST_TIMEOUT_MSEC, isJsonContentType, type FetchLike } from "@modelcontextprotocol/client";

import type { Credential } from "@quasit/connections";

import { responseBody } from "./mcp-response.js";

interface Message {
  id?: unknown;
  method?: unknown;
  params?: { requestId?: unknown };
}

function parse(body: RequestInit["body"]): Message | undefined {
  if (typeof body !== "string") return undefined;
  const message: unknown = JSON.parse(body);
  return typeof message === "object" && message !== null && !Array.isArray(message) ? message : undefined;
}

/** A redirect fails its exchange, so no request spans more than one response. */
function unredirected(response: Response) {
  if (response.status < 300 || response.status > 399) return response;
  response.body?.cancel().catch(() => undefined);
  throw new Error("Redirect not followed");
}

/** An exchange that carries no request needs only its status and headers, so its body is never read. */
async function headersOnly(url: URL, init: RequestInit) {
  const bound = new AbortController();
  const timer = setTimeout(() => {
    bound.abort(new Error("No response headers"));
  }, DEFAULT_REQUEST_TIMEOUT_MSEC);
  const signal = init.signal ? AbortSignal.any([init.signal, bound.signal]) : bound.signal;
  try {
    const response = unredirected(await fetch(url, { ...init, signal }));
    response.body?.cancel().catch(() => undefined);
    const { status, statusText, headers } = response;
    return new Response(null, { status, statusText, headers });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The fetch the SDK transport uses. It attaches the credential only to requests for the configured origin.
 * Neither the platform nor the SDK follows a redirect: one fails its exchange, whatever it points at.
 * Every GET is answered locally with 405, as a server without one would answer: the connection opens no
 * standalone stream and does not resume a response stream.
 * A message that is not a request waits at most the SDK's request timeout for its response headers.
 * A request answered with 202 fails, since that answer carries no result.
 * Each request's response is tracked by its JSON-RPC ID until it ends. `settle(id)` ends it once its result
 * has arrived, so a server that holds the stream open holds nothing. A cancelled request's response ends too.
 * `pending()` counts the responses still tracked. `answeredJson(id)` says, once, whether a request got a
 * JSON response, which the SDK has read in full by the time its `send` resolves.
 */
export function mcpFetch(endpoint: URL, auth: Credential | undefined) {
  const open = new Map<unknown, () => void>();
  const json = new Set<unknown>();
  const settle = (id: unknown) => {
    open.get(id)?.();
  };
  const fetcher: FetchLike = async (input, init = {}) => {
    if (init.method === "GET") return new Response(null, { status: 405 });
    const url = new URL(input);
    const headers = new Headers(init.headers);
    if (auth && url.origin === endpoint.origin) headers.set(auth.header, auth.secret);
    const message = parse(init.body);
    if (message?.method === "notifications/cancelled") settle(message.params?.requestId);
    const id = typeof message?.method === "string" ? message.id : undefined;
    if (id === undefined) return headersOnly(url, { ...init, headers, redirect: "manual" });
    const local = new AbortController();
    let end = () => {
      local.abort();
    };
    const release = () => {
      if (open.get(id) === end) open.delete(id);
    };
    open.set(id, end);
    const signal = init.signal ? AbortSignal.any([init.signal, local.signal]) : local.signal;
    let response: Response;
    try {
      response = unredirected(await fetch(url, { ...init, headers, signal, redirect: "manual" }));
    } catch (error) {
      release();
      throw error;
    }
    if (response.status === 202) {
      release();
      response.body?.cancel().catch(() => undefined);
      throw new Error("Request answered with 202, which carries no result");
    }
    if (!response.body) {
      release();
      return response;
    }
    if (isJsonContentType(response.headers.get("content-type") ?? "")) json.add(id);
    const body = responseBody(response.body, release);
    if (open.get(id) === end) {
      end = body.finish;
      open.set(id, end);
    }
    const { status, statusText } = response;
    return new Response(body.stream, { status, statusText, headers: response.headers });
  };
  const answeredJson = (id: unknown) => json.delete(id);
  return { fetch: fetcher, settle, pending: () => open.size, answeredJson };
}
