import { describe, expect, it, vi } from "vitest";

import { codes, QuasitError, type RunSummary } from "@quasit/core";

import { withPostgres } from "../../../store-postgres/test/database.js";
import { call, settledRun } from "../support/api-workspace.js";
import { notifying } from "../support/failure-workspace.js";
import { fakeTimers, named, triggerFiles, triggerServer } from "../support/trigger-workspace.js";

type Options = NonNullable<Parameters<typeof triggerServer>[1]>;
type Opened = Awaited<ReturnType<typeof triggerServer>>;

/** A workflow whose source delivers one item once and whose task fails, with `ops/notify` as the failure task. */
const files = notifying(triggerFiles({ flow: "[{ source: claim, every: 60 }]" }));

/** Start a run through `POST /runs` and wait until it is no longer running. */
async function posted(port: number, body: object) {
  const started = await call(port, "POST", "/runs", JSON.stringify(body));
  expect(started.status).toBe(202);
  const { runId } = started.json as { runId: string };
  await settledRun(port, runId);
  return runId;
}

function originCases(open: (options: Options) => Promise<Opened>) {
  it("records the origin each way of starting a run gives it, and the failed run only on a failure report", async () => {
    fakeTimers();
    let delivered = false;
    const t = await open({
      api: true,
      handlers: {
        claim: () => (delivered ? { items: [] } : ((delivered = true), { items: [1] })),
        flow: () => {
          throw new QuasitError(codes.tool, "Failed");
        },
      },
    });
    await t.until(() => t.count("notification sent") === 1);
    const port = t.server.apiPort ?? 0;
    const triggered = String(t.entries.find(entry => entry.msg === "run started")?.runId);
    const requested = await posted(port, { task: "ops/notify" });
    const tested = await posted(port, { task: "ops/notify", test: {} });
    const listed = await call(port, "GET", "/runs");
    expect(listed.status).toBe(200);
    const { runs } = listed.json as { runs: RunSummary[] };
    expect(runs).toHaveLength(4);
    const report = runs.find(run => run.origin === "failure");
    const byId = (runId: string) => runs.find(run => run.runId === runId);
    expect(byId(triggered)).toMatchObject({
      task: "flow",
      origin: "trigger",
      workflow: { id: named("flow#claim").workflow },
    });
    expect(report).toMatchObject({ task: "ops/notify", origin: "failure", failedRun: triggered });
    expect(byId(requested)).toMatchObject({ task: "ops/notify", origin: "request" });
    expect(byId(tested)).toMatchObject({ task: "ops/notify", origin: "request", test: true });
    for (const runId of [triggered, requested, tested]) {
      expect(Object.keys(byId(runId) ?? {})).not.toContain("failedRun");
    }
    for (const runId of [requested, tested]) {
      expect(Object.keys(byId(runId) ?? {})).not.toContain("workflow");
    }
    expect(Object.keys(byId(requested) ?? {})).not.toContain("test");
    // The run's own read answers the same summary as the list.
    const read = await call(port, "GET", "/runs/" + String(report?.runId));
    expect((read.json as { run: RunSummary }).run).toMatchObject({ origin: "failure", failedRun: triggered });
    const origin = async (query: string) => {
      const got = await call(port, "GET", "/runs?" + query);
      return (got.json as { runs: RunSummary[] }).runs.map(run => run.runId);
    };
    expect(await origin("origin=failure")).toEqual([report?.runId]);
    expect(await origin("origin=trigger")).toEqual([triggered]);
    expect((await origin("origin=request")).sort()).toEqual([requested, tested].sort());
    expect(await origin("origin=request&test=true")).toEqual([tested]);
    // The fake clock stands still, and a window counts only runs started before the request, so move it on.
    vi.setSystemTime(Date.now() + 1);
    const counted = await call(port, "GET", "/runs/stats?origin=request&task=ops/notify&test=false");
    expect((counted.json as { runs: number }).runs).toBe(1);
  });
}

describe("the origin of a run in memory", () => {
  originCases(options => triggerServer(files, options));
});

withPostgres("the origin of a run in Postgres", url => {
  originCases(options => triggerServer(files, { ...options, url: url() }));
});
