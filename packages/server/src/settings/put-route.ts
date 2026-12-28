import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { codes } from "@quasit/core";

import { fail } from "../api/failure.js";
import { checked } from "../request/check.js";
import { jsonBody } from "../runs/request.js";
import { globalRequest } from "../runs/route.js";
import { secretsOff } from "../secrets/route.js";
import type { LogEntry } from "../triggers/run.js";

import { type SettingsBody, settingsRequest } from "./request.js";
import type { SettingsRoute } from "./route.js";

/** The largest body `PUT /settings` reads, counted while reading. A document of a few hundred kilobytes fits. */
export const settingsMaxBytes = 1048576;

const ignored = () => undefined;

export function putSettingsRoute(
  app: Hono,
  workflows: SettingsRoute["workflows"],
  log: (entry: LogEntry) => void,
  track: (work: Promise<void>) => void,
) {
  const logged = (reason: string) => {
    log({ level: "error", msg: "settings refused", code: codes.invalid, reason });
  };
  const refused = (c: Context, message: string) => {
    logged(message);
    return c.json({ code: codes.invalid, message }, 400);
  };
  // Before the check, so a body over the limit is refused as it is read and the check never parses it.
  const limited = bodyLimit({ maxSize: settingsMaxBytes, onError: c => fail(c, codes.limit) });
  app.put("/settings", globalRequest, limited, checked("writeSettings", logged), async c => {
    let request: Awaited<ReturnType<typeof settingsRequest>>;
    try {
      request = await settingsRequest((await jsonBody(c)) as SettingsBody);
    } catch (error) {
      return refused(c, (error as Error).message);
    }
    const writing = workflows.write(request.version, request.settings, request.secrets);
    track(writing.then(ignored, ignored));
    const written = await writing.catch(() => codes.unavailable);
    if (written === "secrets_off") {
      return c.json(secretsOff, 403);
    }
    if (typeof written === "string") {
      return fail(c, written);
    }
    if ("refused" in written) {
      return refused(c, written.refused);
    }
    const { size } = request.secrets;
    log({ level: "info", msg: "settings stored", version: written.stored.version, ...(size > 0 && { secrets: size }) });
    return c.json({ ...written.stored, problems: workflows.problems() });
  });
}
