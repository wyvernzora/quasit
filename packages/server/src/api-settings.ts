import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { codes } from "@quasit/core";

import { fail } from "./api-failure.js";
import { globalRequest } from "./api-runs.js";
import { jsonBody } from "./run-request.js";
import { settingsDocument } from "./settings-document.js";
import type { SettingsKeeper } from "./settings-keeper.js";
import { isObject } from "./test-plan-request.js";
import type { LogEntry } from "./trigger-run.js";

/** The largest body `PUT /settings` reads, counted while reading. A document of a few hundred kilobytes fits. */
export const settingsMaxBytes = 1048576;

/** What `PUT /settings` checks before it writes: the body's shape and then the document's. */
async function request(body: unknown) {
  if (!isObject(body)) throw new Error("Expected an object at /");
  const unknown = Object.keys(body).find(key => key !== "version" && key !== "settings");
  if (unknown !== undefined) throw new Error("Unknown field in /");
  const { version } = body;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0)
    throw new Error("Expected a nonnegative safe integer at /version");
  return { version, settings: await settingsDocument(body.settings, "/settings") };
}

/**
 * `GET /settings` answers the stored document and its version. `PUT /settings` replaces the whole document, only when
 * the version it names is the one stored, so a client never overwrites a write it has not read. A refusal's message
 * names a path and a rule, never a value, and so does its log entry. A store that cannot be read or written is
 * `unavailable`, and each write is tracked, so shutdown waits for it before the store closes.
 */
export function settingsRoute(
  app: Hono,
  keeper: SettingsKeeper,
  log: (entry: LogEntry) => void,
  track: (work: Promise<void>) => void,
) {
  app.get("/settings", async c => {
    const stored = await keeper.read().catch(() => undefined);
    return stored ? c.json(stored) : fail(c, codes.unavailable);
  });
  const refused = (c: Context, message: string) => {
    log({ level: "error", msg: "settings refused", code: codes.invalid, reason: message });
    return c.json({ code: codes.invalid, message }, 400);
  };
  const limited = bodyLimit({ maxSize: settingsMaxBytes, onError: c => fail(c, codes.limit) });
  app.put("/settings", globalRequest, limited, async c => {
    let checked: Awaited<ReturnType<typeof request>>;
    try {
      checked = await request(await jsonBody(c));
    } catch (error) {
      return refused(c, (error as Error).message);
    }
    const writing = keeper.replace(checked.version, checked.settings);
    track(
      writing.then(
        () => undefined,
        () => undefined,
      ),
    );
    const stored = await writing.catch(() => null);
    if (stored === null) return fail(c, codes.unavailable);
    if (stored === undefined) return fail(c, "conflict");
    log({ level: "info", msg: "settings stored", version: stored.version });
    return c.json(stored);
  });
}
