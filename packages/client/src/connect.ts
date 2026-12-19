import { addAbortListener, once } from "node:events";
import { connect as tcpConnect, isIP } from "node:net";
import { connect as tlsConnect } from "node:tls";

import { isLoopback, Peer, VERSION } from "@quasit/protocol";

import { callbacks, type ActiveTurns } from "./callbacks.js";
import { createClient, type Client } from "./client.js";

/** Address and credentials for one worker connection. */
export interface ConnectionOptions {
  /** Defaults to 127.0.0.1. Only literal loopback addresses allow plaintext TCP. */
  host?: string;
  port: number;
  /** Shared worker secret sent during initialization. Provider credentials stay on the worker. */
  token: string;
  /** Pass {} for system trust, ca for a private issuer, or servername to override the certificate hostname. */
  tls?: { ca?: string | Buffer; servername?: string };
  /** Abort to disconnect this entire client, including during setup or session creation. */
  signal?: AbortSignal;
}

/**
 * Open a socket and complete authentication and protocol negotiation before returning.
 * The caller owns the connection and should close it when all sessions have ended.
 * A disconnect ends those sessions. Quasit never replays requests on a new socket.
 *
 * @throws If transport setup, certificate verification or initialization fails.
 */
export async function connect({ host = "127.0.0.1", port, token, tls, signal }: ConnectionOptions): Promise<Client> {
  signal?.throwIfAborted();
  if (!tls && !isLoopback(host)) throw new Error("TLS is required outside loopback");
  const socket = tls
    ? tlsConnect({
        host,
        port,
        servername: tls.servername ?? (isIP(host) ? "" : host),
        ...(tls.ca && { ca: tls.ca }),
        rejectUnauthorized: true,
      })
    : tcpConnect({ host, port });
  const active: ActiveTurns = new Map();
  const { handlers, update, abortAll } = callbacks(active);
  const peer = new Peer(socket, handlers, update);
  // Stop queued callbacks immediately. Socket close events arrive on a later tick.
  const cancellation =
    signal &&
    addAbortListener(signal, () => {
      peer.close();
    });
  peer.signal.addEventListener(
    "abort",
    () => {
      cancellation?.[Symbol.dispose]();
      abortAll();
    },
    { once: true },
  );
  try {
    const timeout = AbortSignal.timeout(10000);
    await once(socket, tls ? "secureConnect" : "connect", {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const { capabilities } = await peer.call("initialize", { version: VERSION, token }, AbortSignal.timeout(10000));
    return createClient(peer, active, capabilities.includes("prompt-usage"));
  } catch (error) {
    peer.close();
    throw error;
  }
}
