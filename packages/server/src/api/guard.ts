import { MIMEType } from "node:util";

import type { MiddlewareHandler } from "hono";

import { codes } from "@quasit/core";

import { fail } from "./failure.js";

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

/**
 * The checks before every route. A foreign `Host` is refused first, then every request until `ready()`, then a `POST`
 * or `PUT` that is not `application/json`, which no browser sends across origins without a preflight that is never
 * answered. No response is cached.
 */
export function apiGuard(ready: () => boolean): MiddlewareHandler {
  return async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (!loopbackNames.has(hostname(c.req.header("host")) ?? "")) {
      return fail(c, "forbidden");
    }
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
