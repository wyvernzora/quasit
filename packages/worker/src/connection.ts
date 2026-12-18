import { createHash, timingSafeEqual } from "node:crypto";
import type { Socket } from "node:net";

import { codes, Peer, QuasitError, VERSION, type Handlers } from "@quasit/protocol";
import type { Runtime } from "@quasit/runtime";

import type { Worker } from "./options.js";
import type { Metrics } from "./metrics.js";
import { createSessions } from "./sessions.js";

const digest = (value: string) => createHash("sha256").update(value).digest();

export function createAcceptor(worker: Worker, runtime: Runtime, metrics: Metrics, token: string) {
  const { id } = worker;
  const credentials = digest(token);
  return function accept(socket: Socket) {
    let authenticated = false;
    const handshake = setTimeout(() => {
      peer.close();
    }, 10000);

    function authorize(target?: string) {
      if (!authenticated) throw new QuasitError(codes.unauthorized, "Initialize first");
      if (target !== undefined && target !== id) throw new QuasitError(codes.unavailable, "Unknown worker");
    }
    const handlers: Handlers = {
      initialize(params) {
        if (authenticated || !timingSafeEqual(credentials, digest(params.token)))
          throw new QuasitError(codes.unauthorized, "Authentication failed");
        if (params.version !== VERSION) throw new QuasitError(codes.version, "Unsupported protocol version");
        authenticated = true;
        clearTimeout(handshake);
        return {
          version: VERSION,
          capabilities: ["sessions", "client-tools", "structured", "cancel"],
        };
      },
      "workers/list"() {
        authorize();
        return [worker];
      },
      "workers/describe"(params) {
        authorize(params.worker);
        return worker;
      },
      "models/list"(params) {
        authorize(params.worker);
        return [...runtime.models];
      },
      "session/new"(params) {
        authorize(params.worker);
        return sessions.open(params);
      },
      "session/prompt"(params) {
        authorize();
        return sessions.prompt(params);
      },
      "session/cancel"({ sessionId, turnId }) {
        authorize();
        sessions.cancel(sessionId, turnId);
        return {};
      },
      "session/close"({ sessionId }) {
        authorize();
        sessions.close(sessionId);
        return {};
      },
    };
    const peer = new Peer(socket, handlers);
    const sessions = createSessions(worker, runtime, metrics, peer);
    peer.signal.addEventListener(
      "abort",
      () => {
        clearTimeout(handshake);
        sessions.closeAll();
      },
      { once: true },
    );
  };
}
