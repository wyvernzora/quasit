import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import type { PublishDraftBody } from "@quasit/api";
import { codes } from "@quasit/core";

import { checkFailure, checkMaxBytes } from "../check/route.js";
import type { CommitSource } from "../api/app.js";
import { fail } from "../api/failure.js";
import { checked } from "../request/check.js";
import { globalRequest } from "../runs/route.js";
import { jsonBody } from "../runs/request.js";
import type { LogEntry } from "../triggers/run.js";

import type { Published } from "./gate.js";

/**
 * `POST /draft/publish` publishes the draft, or pushes the files its body carries, where the draft's other routes
 * exist. The body is read up to the ceiling of a draft write. Without `publish`, as without
 * `--publish`, it is refused as `publish_off` before a body is read. A refusal for a rule, `invalid`, and one of the
 * check, the commit or the gate, `rejected`, carry what refused it; every other refusal is its code alone, as the API
 * answers. A check that stops is answered and logged as `POST /check` answers it. Each publish is tracked, so shutdown
 * waits for it. A body the API document refuses is logged as the publish's own refusals are.
 */
export function publishRoute(
  app: Hono,
  { publish, commit }: Pick<CommitSource, "publish" | "commit">,
  log: (entry: LogEntry) => void,
  track: (work: Promise<void>) => void,
) {
  const path = "/draft/publish";
  if (!publish) {
    app.post(path, c => fail(c, "publish_off"));
    return;
  }
  const logged = (reason: string) => {
    const from = commit();
    log({ level: "error", msg: "publish refused", code: codes.invalid, ...(from !== undefined && { from }), reason });
  };
  // Before the check, so a body over the limit is refused as it is read and the check never parses it.
  const limited = bodyLimit({ maxSize: checkMaxBytes, onError: c => fail(c, codes.limit) });
  app.post(path, globalRequest, limited, checked("publishDraft", logged), async c => {
    const work = publish((await jsonBody(c)) as PublishDraftBody, c.req.raw.signal);
    track(
      work.then(
        () => undefined,
        () => undefined,
      ),
    );
    try {
      return answerPublished(c, await work);
    } catch (error) {
      return checkFailure(c, error, log);
    }
  });
}

function answerPublished(c: Context, published: Published) {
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
}
