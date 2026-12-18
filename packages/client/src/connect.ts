import { once } from "node:events";
import { connect as tcpConnect, isIP } from "node:net";
import { connect as tlsConnect } from "node:tls";

import { isLoopback, Peer, VERSION } from "@quasit/protocol";

import { callbacks, type ActiveTurns } from "./callbacks.js";
import { createClient, type Client } from "./client.js";

export interface ConnectionOptions {
  host?: string;
  port: number;
  token: string;
  tls?: { ca?: string | Buffer; servername?: string };
}

export async function connect({ host = "127.0.0.1", port, token, tls }: ConnectionOptions): Promise<Client> {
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
  peer.signal.addEventListener("abort", abortAll);
  try {
    await once(socket, tls ? "secureConnect" : "connect", { signal: AbortSignal.timeout(10000) });
    await peer.call("initialize", { version: VERSION, token }, AbortSignal.timeout(10000));
  } catch (error) {
    peer.close();
    throw error;
  }
  return createClient(peer, active);
}
