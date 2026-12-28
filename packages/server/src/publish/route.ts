import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { codes } from "@quasit/core";

import { checkFailure, checkMaxBytes } from "../check/route.js";
import { fail } from "../api/failure.js";
import { globalRequest } from "../runs/route.js";
import { jsonBody } from "../runs/request.js";
import type { LogEntry } from "../triggers/run.js";

import type { Publish } from "./gate.js";

/**
 * `POST /draft/publish` publishes the draft, or pushes the files its body carries, where the draft's other routes
 * exist. The body is read up to the ceiling of a draft write. Without `publish`, as without
 * `--publish`, it is refused as `publish_off` before a body is read. A refusal for a rule, `invalid`, and one of the
 * check, the commit or the gate, `rejected`, carry what refused it; every other refusal is its code alone, as the API
 * answers. A check that stops is answered and logged as `POST /check` answers it. Each publish is tracked, so shutdown
 * waits for it.
 */
export function publishRoute(
  app: Hono,
  publish: Publish | undefined,
  log: (entry: LogEntry) => void,
  track: (work: Promise<void>) => void,
) {
  const path = "/draft/publish";
  if (!publish) {
    app.post(path, c => fail(c, "publish_off"));
    return;
  }
  const limited = bodyLimit({ maxSize: checkMaxBytes, onError: c => fail(c, codes.limit) });
  app.post(path, globalRequest, limited, async c => {
    const work = publish(await jsonBody(c), c.req.raw.signal);
    track(
      work.then(
        () => undefined,
        () => undefined,
      ),
    );
    try {
      const published = await work;
      if (!("code" in published)) {
        return c.json(published);
      }
      const { code } = published;
      if (code === codes.invalid) {
        return c.json(published, 400);
      }
      if (published.paths) {
        return c.json(published, 409);
      }
      return code === "rejected" ? c.json(published, 422) : fail(c, code);
    } catch (error) {
      return checkFailure(c, error, log);
    }
  });
}
