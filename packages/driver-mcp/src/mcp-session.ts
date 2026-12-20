import { addAbortListener } from "node:events";

import { ProtocolError, SdkError, SdkErrorCode, type Client } from "@modelcontextprotocol/client";

import type { Credential } from "@quasit/connections";

import { endedWithoutResult, mcpLink, type McpLink } from "./mcp-link.js";

/**
 * A JSON-RPC error answer or a local result check leaves the session usable. Anything else may not,
 * including a response stream that ended without its result.
 */
function broken(error: unknown) {
  if (error instanceof ProtocolError) return endedWithoutResult(error);
  return !(error instanceof SdkError && error.code === SdkErrorCode.InvalidResult);
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal) {
  signal.throwIfAborted();
  const stopped = Promise.withResolvers<never>();
  const listener = addAbortListener(signal, () => {
    stopped.reject(new Error("aborted"));
  });
  return Promise.race([promise, stopped.promise]).finally(() => {
    listener[Symbol.dispose]();
  });
}

interface Shared extends McpLink {
  calls: number;
  retired: boolean;
}

/**
 * One SDK client per connection, connected on first use and shared by every run. A failed or timed-out
 * handshake, a closed transport or an error that may mean a broken session, such as an oversized
 * response, retires the client: new calls connect again, calls already in flight on it finish, and it
 * closes when the last one has. A call still waiting for the handshake of a client that is retired
 * meanwhile connects again. Closing the connection closes every client at once, even one still in its
 * handshake.
 */
export function mcpSession(endpoint: URL, auth: Credential | undefined) {
  const live = new Set<Shared>();
  let current: Shared | undefined;
  let closed = false;

  function shut(link: Shared) {
    live.delete(link);
    return link.client.close().catch(() => undefined);
  }

  function retire(link: Shared) {
    if (link.retired) return;
    if (current === link) current = undefined;
    link.retired = true;
    if (link.calls === 0) void shut(link);
  }

  function release(link: Shared) {
    link.calls--;
    if (link.retired && link.calls === 0) void shut(link);
  }

  function connect() {
    const link: Shared = {
      ...mcpLink(endpoint, auth, () => {
        retire(link);
      }),
      calls: 0,
      retired: false,
    };
    link.ready.catch(() => {
      retire(link);
    });
    live.add(link);
    current = link;
    return link;
  }

  async function use<T>(signal: AbortSignal, action: (client: Client, signal: AbortSignal) => Promise<T>) {
    for (;;) {
      if (closed) throw new Error("Connection closed");
      const link = current ?? connect();
      // Counted while it waits, so the client cannot close under it. A failed handshake fails the call.
      link.calls++;
      try {
        const client: Client = await abortable(link.ready, signal);
        if (link.retired) continue;
        return await action(client, signal);
      } catch (error) {
        if (!signal.aborted && broken(error)) retire(link);
        throw error;
      } finally {
        release(link);
      }
    }
  }

  async function close() {
    closed = true;
    current = undefined;
    await Promise.all(Array.from(live, shut));
  }

  return { use, close };
}
