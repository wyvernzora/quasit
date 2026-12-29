import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { codes } from "@quasit/core";

import { fail, failure } from "../api/failure.js";
import { empty } from "../pull/route.js";
import { checked } from "../request/check.js";
import { globalRequest } from "../runs/route.js";

import type { RunOnce } from "./run.js";

/** The path `workflowRunRoute` answers, with the methods it allows. */
export const workflowRunPath: [string, string] = ["/workflows/:id/run", "POST"];

/**
 * `POST /workflows/<id>/run` ticks the workflow once now and answers as soon as what the tick did is known: `202` with
 * the run it started, which is answered once admitted as `POST /runs` answers, or `200` `{}` for a poll with no items.
 * It takes the bodies `POST /pull` takes. A poll that fails is `502` `poll_failed` with the source's code as `error`,
 * whatever that code is, so a client never reads the source's fault as its own, and a run the engine refuses is answered
 * as `POST /runs` answers that. A trigger store that fails is `503` `unavailable`. A workflow that breaks a rule is
 * `409` `invalid` with the rule, one whose tick would be skipped is `409` `running`, and one whose tick a settings write
 * cancelled is `409` `conflict`.
 */
export function workflowRunRoute(app: Hono, runOnce: (id: string) => Promise<RunOnce>) {
  const limited = bodyLimit({ maxSize: 1024, onError: c => fail(c, codes.limit) });
  app.post("/workflows/:id/run", globalRequest, limited, checked("runWorkflow"), async c => {
    if (!empty(await c.req.text())) {
      return fail(c, codes.invalid);
    }
    const asked = await runOnce(c.req.param("id")).catch(() => codes.internal);
    if (typeof asked === "string") {
      return fail(c, asked);
    }
    if ("invalid" in asked) {
      return c.json({ code: codes.invalid, message: asked.invalid }, 409);
    }
    const ticked = await asked.ticking;
    if (ticked === "empty") {
      return c.json({}, 200);
    }
    if (ticked === "replaced") {
      return fail(c, "conflict");
    }
    if (ticked === "closed") {
      return fail(c, codes.closed);
    }
    if (ticked === "unavailable") {
      return fail(c, codes.unavailable);
    }
    if ("runId" in ticked) {
      return c.json({ runId: ticked.runId }, 202);
    }
    return "refused" in ticked ? failure(c, ticked.refused) : fail(c, "poll_failed", { error: ticked.failed });
  });
}
