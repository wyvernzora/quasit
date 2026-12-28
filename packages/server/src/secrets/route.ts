import type { Context, Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";

import { isHeaderValue, isSecretName } from "@quasit/connections";
import { codes } from "@quasit/core";

import { fail } from "../api/failure.js";
import type { SettingsRoute } from "../settings/route.js";
import { globalRequest } from "../runs/route.js";
import { checked } from "../request/check.js";
import { jsonBody } from "../runs/request.js";
import { isObject } from "../request/test-plan.js";
import type { LogEntry } from "../triggers/run.js";

import { keyVariable } from "./encryption-key.js";

/** The paths `secretsRoute` answers, with the methods each allows. */
export const secretPaths: [string, string][] = [
  ["/secrets", "GET, HEAD"],
  ["/secrets/:name", "PUT, DELETE"],
];

/** The largest body `PUT /secrets/<name>` reads, counted while reading. A value that fits a header fits. */
export const secretMaxBytes = 65536;

/** The answer to a write that would set a secret on a server that keeps none. */
export const secretsOff = {
  code: "secrets_off",
  message: `The secret store is off: set ${keyVariable} to keep secrets`,
};

/** The value of a `PUT` body, or the rule it breaks, which never quotes it. */
function valueOf(body: unknown) {
  if (!isObject(body)) return { refused: "Expected an object at /" };
  if (Object.keys(body).some(key => key !== "value")) return { refused: "Unknown field in /" };
  const { value } = body;
  if (typeof value !== "string" || !isHeaderValue(value)) return { refused: "Expected a valid header value at /value" };
  return { value };
}

/**
 * `GET /secrets` lists each secret's name and when it was set, and whether it is unreadable, but never a value.
 * `PUT /secrets/<name>` sets one and `DELETE /secrets/<name>` removes one. Without a store every write is refused as
 * `secrets_off` and the list says `enabled: false`. A refusal names a rule, never the value or the name it refused. A
 * store that cannot be read or written is `unavailable`, and each write is tracked, so shutdown waits for it. A write
 * works out the connections again before it is answered.
 */
export function secretsRoute(
  app: Hono,
  { secrets, reconnect }: Pick<SettingsRoute, "secrets" | "reconnect">,
  log: (entry: LogEntry) => void,
  track: (work: Promise<void>) => void,
) {
  if (!secrets) {
    app.get("/secrets", checked("listSecrets"), c => c.json({ enabled: false, secrets: [] }));
    // Decided before the body is read, as the other routes that may be off decide it.
    app.on(["PUT", "DELETE"], "/secrets/:name", c => c.json(secretsOff, 403));
    return;
  }
  app.get("/secrets", checked("listSecrets"), async c => {
    const listed = await secrets.list().catch(() => undefined);
    if (!listed) return fail(c, codes.unavailable);
    return c.json({ enabled: true, secrets: listed });
  });
  const refused = (c: Context, message: string) => {
    log({ level: "error", msg: "secret refused", code: codes.invalid, reason: message });
    return c.json({ code: codes.invalid, message }, 400);
  };
  const named: MiddlewareHandler = async (c, next) => {
    if (!isSecretName(c.req.param("name") ?? "")) return refused(c, "Expected 1 to 64 of A-Z a-z 0-9 _ - as the name");
    await next();
  };
  async function write(c: Context, stored: Promise<void>, msg: string) {
    // Answered once the connections that name it have been built again, so the next run sends the new value.
    const work = stored.then(reconnect);
    track(work.catch(() => undefined));
    if (!(await work.then(() => true).catch(() => false))) return fail(c, codes.unavailable);
    log({ level: "info", msg, name: c.req.param("name") ?? "" });
    return c.body(null, 204);
  }
  const limited = bodyLimit({ maxSize: secretMaxBytes, onError: c => fail(c, codes.limit) });
  app.put("/secrets/:name", globalRequest, named, limited, async c => {
    const found = valueOf(await jsonBody(c));
    if ("refused" in found) return refused(c, found.refused);
    return write(c, secrets.set(c.req.param("name"), found.value), "secret set");
  });
  app.delete("/secrets/:name", named, c => write(c, secrets.delete(c.req.param("name")), "secret deleted"));
}
