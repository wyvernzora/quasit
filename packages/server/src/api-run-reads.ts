import type { Hono } from "hono";

import { codes, type RunReader, type RunSummary } from "@quasit/core";

import { fail } from "./api-failure.js";
import { listQuery, runPage } from "./run-list.js";

/** `GET /runs` and `GET /runs/<runId>` only read history: they never call a task, a tool or a model. */
export function runReads(app: Hono, reader: RunReader) {
  app.get("/runs", async c => {
    const query = listQuery(name => c.req.queries(name));
    if (!query) return fail(c, codes.invalid);
    // ponytail: reads every summary in history on each request, filtering and paging here, so its cost grows with
    // history. When history outgrows this, a page in the run reader contract, taking the filters, the position the
    // cursor names and the limit, would replace reading everything.
    const runs: RunSummary[] = [];
    for await (const summary of reader.list()) runs.push(summary);
    return c.json(runPage(runs, query));
  });
  app.get("/runs/:runId", async c => {
    const trace = await reader.read(c.req.param("runId"));
    if (!trace) return fail(c, "not_found");
    const { runId, task, startedAt, status, endedAt, commit, test, overlayDigest, workflow, events, incompleteTail } =
      trace;
    const pinned = { ...(commit !== undefined && { commit }), ...(overlayDigest !== undefined && { overlayDigest }) };
    const ended = endedAt !== undefined && { endedAt };
    const run = {
      runId,
      task,
      startedAt,
      status,
      ...ended,
      ...pinned,
      ...(test && { test }),
      ...(workflow && { workflow }),
    };
    return c.json({ run, events, ...(incompleteTail && { incompleteTail }) });
  });
}
