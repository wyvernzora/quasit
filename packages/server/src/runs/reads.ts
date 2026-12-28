import type { Hono } from "hono";

import { codes, type RunReader, type RunSummary } from "@quasit/core";

import { fail } from "../api/failure.js";
import { checked } from "../request/check.js";
import { checkedParameters } from "../request/values.js";
import { hourMs, type TokensKeeper } from "../engine/token-counts.js";

import { statsQuery, statsTally } from "./stats.js";
import { listQuery, runPage } from "./list.js";

/** The whole UTC hours `GET /runs/tokens` answers, eight days, which hold today and the six days before in any zone. */
const tokenHours = 192;

/**
 * `GET /runs`, `GET /runs/stats` and `GET /runs/<runId>` only read history, and `GET /runs/tokens` the counts `tokens`
 * reads: they never call a task, a tool or a model.
 */
export function runReads(app: Hono, reader: RunReader, tokens: TokensKeeper["hours"]) {
  listRoute(app, reader);
  // Before `/runs/:runId`, which would otherwise answer it. The engine's run IDs are UUIDs, so none is `stats`.
  statsRoute(app, reader);
  // Before `/runs/:runId` too, and no run ID is `tokens` either.
  tokensRoute(app, tokens);
  runRoute(app, reader);
}

function listRoute(app: Hono, reader: RunReader) {
  app.get("/runs", checked("listRuns"), async c => {
    const query = listQuery(checkedParameters(c).query);
    if (!query) {
      return fail(c, codes.invalid);
    }
    // ponytail: reads every summary in history on each request, filtering and paging here, so its cost grows with
    // history. When history outgrows this, a page in the run reader contract, taking the filters, the position the
    // cursor names and the limit, would replace reading everything.
    const runs: RunSummary[] = [];
    for await (const summary of reader.list()) {
      runs.push(summary);
    }
    return c.json(runPage(runs, query));
  });
}

function statsRoute(app: Hono, reader: RunReader) {
  app.get("/runs/stats", checked("readRunStats"), async c => {
    // `checked` has held each parameter to the document, so the query is the parameters the document describes.
    const tally = statsTally(statsQuery(c.req.query()), Date.now());
    // ponytail: reads every summary in history on each request and counts here, so its cost grows with history, the
    // ceiling it shares with `GET /runs`. The same page in the run reader contract would bound it by the window.
    for await (const summary of reader.list()) {
      tally.add(summary);
    }
    return c.json(tally.answer());
  });
}

function tokensRoute(app: Hono, tokens: TokensKeeper["hours"]) {
  app.get("/runs/tokens", checked("readTokenCounts"), async c => {
    // The document lists no parameter, which a schema cannot make refuse the ones it does not name.
    if (new URL(c.req.url).search !== "") {
      return fail(c, codes.invalid);
    }
    const to = (Math.floor(Date.now() / hourMs) + 1) * hourMs;
    const from = to - tokenHours * hourMs;
    const hours = await tokens(from, to).catch(() => undefined);
    if (!hours) {
      return fail(c, codes.unavailable);
    }
    return c.json({ from: new Date(from).toISOString(), to: new Date(to).toISOString(), hours });
  });
}

function runRoute(app: Hono, reader: RunReader) {
  app.get("/runs/:runId", checked("readRun"), async c => {
    const trace = await reader.read(c.req.param("runId"));
    if (!trace) {
      return fail(c, "not_found");
    }
    const { runId, task, startedAt, status, endedAt, commit, test, overlayDigest, workflow, events, incompleteTail } =
      trace;
    const { origin, failedRun } = trace;
    const pinned = { ...(commit !== undefined && { commit }), ...(overlayDigest !== undefined && { overlayDigest }) };
    const ended = endedAt !== undefined && { endedAt };
    const started = { ...(origin !== undefined && { origin }), ...(failedRun !== undefined && { failedRun }) };
    const run = {
      runId,
      task,
      startedAt,
      status,
      ...ended,
      ...pinned,
      ...(test && { test }),
      ...(workflow && { workflow }),
      ...started,
    };
    return c.json({ run, events, ...(incompleteTail && { incompleteTail }) });
  });
}
