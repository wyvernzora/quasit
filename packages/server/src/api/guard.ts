import { MIMEType } from "node:util";

import type { Context, MiddlewareHandler } from "hono";

import { codes } from "@quasit/core";

import { fail } from "./failure.js";

/** Who every request that needs no token is from, and who does what the server does by itself. */
export const localPrincipal = "local";

/** What the context of each request has for the routes, once it is let in. */
export interface Asking {
  Variables: { readonly principal: string };
}

type Admitted = { readonly principal: string } | { readonly refused: "forbidden" | "unauthenticated" | "unavailable" };

/** Says who a request is from, or why it is not let in. It reads nothing of the body. */
export type Admission = (c: Context) => Admitted | Promise<Admitted>;

/** The only hostnames a `Host` header may name, so that a page whose name resolves to this machine is refused. */
const loopbackNames = new Set(["localhost", "127.0.0.1", "[::1]"]);

function hostname(host: string | undefined) {
  try {
    return host === undefined ? undefined : new URL("http://" + host).hostname;
  } catch {
    return undefined;
  }
}

function essence(type: string | undefined) {
  try {
    return type === undefined ? undefined : new MIMEType(type).essence;
  } catch {
    return undefined;
  }
}

const overLoopback: Admission = c =>
  loopbackNames.has(hostname(c.req.header("host")) ?? "") ? { principal: localPrincipal } : { refused: "forbidden" };

/**
 * The checks before every route. Whom `admit` does not let in is refused first, by default for a foreign `Host`, then
 * every request until `ready()`, then a `POST` or `PUT` that is not `application/json`, which no browser sends across
 * origins without a preflight that is never answered. No response is cached.
 */
export function apiGuard(ready: () => boolean, admit = overLoopback): MiddlewareHandler<Asking> {
  return async (c, next) => {
    c.header("Cache-Control", "no-store");
    const admitted = await admit(c);
    if ("refused" in admitted) {
      return fail(c, admitted.refused);
    }
    c.set("principal", admitted.principal);
    if (!ready()) {
      return fail(c, codes.unavailable);
    }
    const writes = c.req.method === "POST" || c.req.method === "PUT";
    if (writes && essence(c.req.header("content-type")) !== "application/json") {
      return fail(c, "unsupported_media_type");
    }
    await next();
  };
}
