import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { codes, QuasitError } from "@quasit/core";
import { checkLimits } from "@quasit/driver-typescript";

import { checkMaxBytes } from "../check/route.js";
import { fail, failure } from "../api/failure.js";
import { filesAnswer, type FilesRoute } from "../workspace/routes/files.js";
import { globalRequest } from "../runs/route.js";
import { bounded } from "../check/queue.js";
import { requestOverlay } from "../request/overlay.js";
import { jsonBody } from "../runs/request.js";
import { isObject } from "../request/test-plan.js";

import { writeOverlay } from "./write.js";

/**
 * `POST /files` takes `{ overlay }` and writes it into the working tree, then answers as `GET /files` does. Without
 * `--save` it is refused as `save_off` before the body is read. The workspace must load under the overlay, with the
 * checks every load gets and a check's deadline, before anything is written, so a refused save writes nothing. Saves run one at a time, so each is
 * checked against what the one before it wrote. Once a save has written, the settings are worked out again over the
 * tasks it wrote, before it is answered.
 */
export function saveRoute(app: Hono, route: FilesRoute) {
  const { overlaid, save, timeoutMs = checkLimits.timeoutMs } = route;
  if (save === undefined) {
    app.post("/files", c => fail(c, "save_off"));
    return;
  }
  let tail: Promise<unknown> = Promise.resolve();
  const limited = bodyLimit({ maxSize: checkMaxBytes, onError: c => fail(c, codes.limit) });
  app.post("/files", globalRequest, limited, async c => {
    const body = await jsonBody(c);
    if (!isObject(body) || !Object.hasOwn(body, "overlay") || Object.keys(body).length !== 1) {
      return fail(c, codes.invalid);
    }
    const requested = requestOverlay(c, body, true);
    if (!("overlay" in requested)) {
      return requested;
    }
    const { overlay } = requested;
    const deadline = Date.now() + timeoutMs;
    const saving = tail.then(async () => {
      await bounded(deadline, c.req.raw.signal, () => overlaid(overlay));
      await writeOverlay(save, overlay);
      await route.saved?.();
    });
    tail = saving.catch(() => undefined);
    try {
      await saving;
    } catch (error) {
      if (error instanceof QuasitError && error.code === codes.invalid) {
        return c.json({ code: error.code, message: error.message }, 400);
      }
      return failure(c, error);
    }
    return filesAnswer(c, route, true);
  });
}
