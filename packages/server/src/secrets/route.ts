import type { Context, Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";

import { codes } from "@quasit/core";

import { fail } from "../api/failure.js";
import type { SettingsRoute } from "../settings/route.js";
import { globalRequest } from "../runs/route.js";
import { checked } from "../request/check.js";
import { jsonBody } from "../runs/request.js";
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
  const logged = (reason: string) => {
    log({ level: "error", msg: "secret refused", code: codes.invalid, reason });
  };
  const off = (c: Context) => c.json(secretsOff, 403);
  // Decided before the request is checked or its body read, as the other routes that may be off decide it.
  const on: MiddlewareHandler = async (c, next) => {
    if (!secrets) {
      return off(c);
    }
    await next();
  };
  const writing = { reconnect, log, track };
  const write = (c: Context, stored: Promise<void>, msg: string) => answerWrite(c, stored, msg, writing);
  // Before the check, so a body over the limit is refused as it is read and the check never parses it.
  const limited = bodyLimit({ maxSize: secretMaxBytes, onError: c => fail(c, codes.limit) });
  app.put("/secrets/:name", on, globalRequest, limited, checked("writeSecret", logged), async c => {
    const { value } = (await jsonBody(c)) as { value: string };
    return secrets ? write(c, secrets.set(c.req.param("name"), value), "secret set") : off(c);
  });
  app.delete("/secrets/:name", on, checked("deleteSecret", logged), c =>
    secrets ? write(c, secrets.delete(c.req.param("name")), "secret deleted") : off(c),
  );
  listRoute(app, secrets);
}

interface Writing {
  readonly reconnect: SettingsRoute["reconnect"];
  readonly log: (entry: LogEntry) => void;
  readonly track: (work: Promise<void>) => void;
}

async function answerWrite(c: Context, stored: Promise<void>, msg: string, { reconnect, log, track }: Writing) {
  // Answered once the connections that name it have been built again, so the next run sends the new value.
  const work = stored.then(reconnect);
  track(work.catch(() => undefined));
  if (!(await work.then(() => true).catch(() => false))) {
    return fail(c, codes.unavailable);
  }
  log({ level: "info", msg, name: c.req.param("name") ?? "" });
  return c.body(null, 204);
}

function listRoute(app: Hono, secrets: SettingsRoute["secrets"]) {
  if (!secrets) {
    app.get("/secrets", checked("listSecrets"), c => c.json({ enabled: false, secrets: [] }));
    return;
  }
  app.get("/secrets", checked("listSecrets"), async c => {
    const listed = await secrets.list().catch(() => undefined);
    if (!listed) {
      return fail(c, codes.unavailable);
    }
    return c.json({ enabled: true, secrets: listed });
  });
}
