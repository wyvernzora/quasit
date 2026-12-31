import { addAbortListener } from "node:events";

import { ProtocolError, SdkError, SdkErrorCode, type Client } from "@modelcontextprotocol/client";

import type { Credential } from "@quasit/connections";

import type { HandOffMessage } from "../http/fetch.js";

import { mcpLink } from "./link.js";
import { closeLink, connectLink, releaseLink, retireLink, type SessionLinks } from "./links.js";
import { endedWithoutResult } from "./stream-end.js";

/**
 * A JSON-RPC error answer or a local result check leaves the session usable. Anything else may not,
 * including a response stream that ended without its result.
 */
function breaksSession(error: unknown) {
  if (error instanceof ProtocolError) {
    return endedWithoutResult(error);
  }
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

/**
 * One SDK client per connection, connected on first use and shared by every run. A failed or timed-out
 * handshake, a closed transport or an error that may mean a broken session, such as an oversized
 * response, retires the client: new calls connect again, calls already in flight on it finish, and it
 * closes when the last one has. A call still waiting for the handshake of a client that is retired
 * meanwhile connects again. Closing the connection closes every client at once, even one still in its
 * handshake.
 */
export function mcpSession(endpoint: URL, auth: Credential | undefined, handOff?: HandOffMessage) {
  const connect = (onClose: () => void) => mcpLink(endpoint, auth, onClose, handOff);
  const links: SessionLinks = { live: new Set(), current: undefined, closed: false };

  async function use<T>(signal: AbortSignal, action: (client: Client, signal: AbortSignal) => Promise<T>) {
    for (;;) {
      if (links.closed) {
        throw new Error("Connection closed");
      }
      const link = links.current ?? connectLink(links, connect);
      // Counted while it waits, so the client cannot close under it. A failed handshake fails the call.
      link.calls++;
      try {
        const client: Client = await abortable(link.ready, signal);
        if (link.retired) {
          continue;
        }
        return await action(client, signal);
      } catch (error) {
        if (!signal.aborted && breaksSession(error)) {
          retireLink(links, link);
        }
        throw error;
      } finally {
        releaseLink(links, link);
      }
    }
  }

  async function close() {
    links.closed = true;
    links.current = undefined;
    await Promise.all(Array.from(links.live, link => closeLink(links, link)));
  }

  return { use, close };
}
