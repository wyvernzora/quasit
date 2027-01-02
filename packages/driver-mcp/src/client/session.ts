import { addAbortListener } from "node:events";

import { ProtocolError, SdkError, SdkErrorCode, type Client } from "@modelcontextprotocol/client";

import type { Credential, GuardRequest } from "@quasit/connections";

import { mcpLink } from "./link.js";
import {
  abandonLink,
  closeLinks,
  connectLink,
  releaseLink,
  retireLink,
  type Connect,
  type SessionLinks,
  type SharedLink,
} from "./links.js";
import { noticing } from "./refusal.js";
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

/** The client of a link once its handshake is done. */
async function readied(links: SessionLinks, link: SharedLink, isWaiting: boolean, signal: AbortSignal) {
  try {
    return await abortable(link.ready, signal);
  } catch (error) {
    if (signal.aborted && links.isGuarded && !isWaiting) {
      abandonLink(links, link);
    }
    throw error;
  }
}

interface FailedUse {
  readonly link: SharedLink;
  /** Whether it waited for a handshake that another call began. */
  readonly isWaiting: boolean;
  readonly isRepeatable: boolean;
}

/** Whether a use that failed goes on over another session. An error that may have broken its own retires that. */
function connectsAgain(links: SessionLinks, { link, isWaiting, isRepeatable }: FailedUse, error: unknown) {
  // The host refused the handshake to the call that began it, and was not asked about this one.
  if (isWaiting && link.isRefused) {
    return true;
  }
  if (!breaksSession(error)) {
    return false;
  }
  retireLink(links, link);
  return isRepeatable;
}

const openLink = ({ current }: SessionLinks) => (current?.isOpen ? current : undefined);

type Action<T> = (client: Client, signal: AbortSignal) => Promise<T>;

export interface UseOptions {
  /**
   * The action changes nothing at the server. It is done once more, over a new session, if it breaks one that was open
   * before this use began, as the first use does after the server has forgotten its sessions. Never set it for a call.
   */
  readonly isRepeatable: true;
}

/**
 * One SDK client per connection, connected on first use and shared by every run. A failed or timed-out
 * handshake, a closed transport or an error that may mean a broken session, such as an oversized
 * response, retires the client: new calls connect again, calls already in flight on it finish, and it
 * closes when the last one has. A call still waiting for the handshake of a client that is retired
 * meanwhile, or that the host refuses to the call that began it, connects again. So does one whose handshake
 * was given up with the call that began it, as it is for a host that guards each message. Closing the
 * connection closes every client at once, even one still in its handshake.
 */
export function mcpSession(endpoint: URL, auth: Credential | undefined, guardMessage?: GuardRequest) {
  const connect: Connect = (onClose, onRefusal) => mcpLink(endpoint, auth, onClose, noticing(guardMessage, onRefusal));
  const links: SessionLinks = {
    live: new Set(),
    current: undefined,
    closed: false,
    isGuarded: guardMessage !== undefined,
  };

  async function use<T>(signal: AbortSignal, action: Action<T>, options?: UseOptions) {
    // A link that broke is never the current one again, so no action is repeated twice.
    const repeatable = options && openLink(links);
    for (;;) {
      if (links.closed) {
        throw new Error("Connection closed");
      }
      const isWaiting = links.current !== undefined;
      const link = links.current ?? connectLink(links, connect);
      // Counted while it waits, so the client cannot close under it. A failed handshake fails the call.
      link.calls++;
      try {
        const client = await readied(links, link, isWaiting, signal);
        if (link.retired) {
          continue;
        }
        return await action(client, signal);
      } catch (error) {
        const failed = { link, isWaiting, isRepeatable: link === repeatable };
        if (signal.aborted || !connectsAgain(links, failed, error)) {
          throw error;
        }
      } finally {
        releaseLink(links, link);
      }
    }
  }

  return { use, close: () => closeLinks(links) };
}
