import { once } from "node:events";
import { createServer } from "node:http";

import { getRequestListener } from "@hono/node-server";
import { Hono } from "hono";

import { codes } from "@quasit/core";

import { pendingWork } from "../server/pending-work.js";
import type { Pull } from "../pull/answer.js";

import { apiApp, type ApiRoutes, type CommitSource } from "./app.js";
import { type Admission, apiGuard, type Asking } from "./guard.js";
import { pageDirectory, pageRoute } from "./page-route.js";
import type { SavedApi } from "./saved/app.js";

/** Where an API listens that asks for no token, whatever the host asks, since whoever reaches it can start runs. */
const loopback = "127.0.0.1";

export interface ApiListener {
  /** Start listening. Rejects with the bind failure, such as `EADDRINUSE`, and then nothing listens. */
  listen(): Promise<void>;
  /** Answer requests. Until then every request is answered `503`. */
  open(): void;
  /** The port it listens on, or undefined when it does not listen. */
  readonly port: number | undefined;
  /** Refuse new connections and drop every open one, including a request that is still being answered. */
  close(): Promise<void>;
  /** Resolves once the outcome of every run it started has been logged. */
  drain(): Promise<void>;
}

/**
 * Serve the HTTP API on `port` of the loopback interface, with `POST /pull` when `pull` is given and the source of a
 * run's tasks when `source` is. Without a port nothing listens.
 */
export function apiListener(
  port: number | undefined,
  routes: Omit<ApiRoutes, "track" | "page">,
  pull?: Pull,
  source?: CommitSource,
): ApiListener {
  const { track, drain } = pendingWork();
  const listener = portListener({ port, host: loopback }, ready =>
    apiApp({ ...routes, track, page: pageDirectory() }, ready, pull, source),
  );
  return Object.assign(listener, { drain });
}

/**
 * Serve the operations on saved tasks and the page in the same way, once `api` is there and the listener is opened.
 * With `tokens`, which lets in by a token alone, it listens on every interface, and without on loopback.
 */
export function savedListener(port: number | undefined, api: Promise<SavedApi>, tokens?: Admission) {
  return portListener({ port, host: tokens ? undefined : loopback }, ready => {
    const app = new Hono<Asking>();
    app.use(apiGuard(ready, tokens));
    pageRoute(app, pageDirectory());
    app.all("*", async c => (await api).fetch(c.req.raw, c.var.principal));
    return app;
  });
}

function portListener(
  { port, host }: { readonly port: number | undefined; readonly host: string | undefined },
  appOf: (ready: () => boolean) => Pick<Hono, "fetch">,
): Omit<ApiListener, "drain"> {
  let ready = false;
  const server = nodeServer(appOf(() => ready));
  return {
    async listen() {
      if (port === undefined) {
        return;
      }
      server.listen(port, host);
      await once(server, "listening");
    },
    open() {
      ready = true;
    },
    get port() {
      const address = server.address();
      return typeof address === "object" && address ? address.port : undefined;
    },
    close() {
      const closed = new Promise<void>(resolve => {
        // Also resolves when it never listened.
        server.close(() => {
          resolve();
        });
      });
      server.closeAllConnections();
      return closed;
    },
  };
}

function nodeServer(app: Pick<Hono, "fetch">) {
  const listener = getRequestListener(app.fetch, {
    // Task code runs in this process, so the adapter must leave the global `Request` and `Response` alone.
    overrideGlobalObjects: false,
    // A request the adapter cannot turn into a `Request`, such as one with a malformed `Host`, never reaches the app.
    errorHandler: () =>
      Response.json({ code: codes.invalid }, { status: 400, headers: { "Cache-Control": "no-store" } }),
  });
  // The adapter answers every failure itself, so its promise never rejects.
  return createServer((request, response) => {
    void listener(request, response);
  });
}
