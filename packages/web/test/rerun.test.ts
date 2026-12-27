import { afterEach, expect, test, vi } from "vitest";

import type { RunSummary } from "../src/api.js";
import { rerun, stillOn } from "../src/rerun.js";

const run: RunSummary = { runId: "r1", task: "s/route", startedAt: 0, status: "succeeded", origin: "request" };

afterEach(() => {
  vi.unstubAllGlobals();
});

test("running a run again while a request for it waits sends none, and settles on that request's answer", async () => {
  let answer: (response: Response) => void = () => undefined;
  const fetch = vi.fn(
    () =>
      new Promise<Response>(resolve => {
        answer = resolve;
      }),
  );
  vi.stubGlobal("fetch", fetch);
  const first = rerun(run, { a: 1 });
  const second = rerun(run, { a: 1 });
  expect(fetch).toHaveBeenCalledTimes(1);
  answer(new Response(JSON.stringify({ runId: "r2" }), { status: 202 }));
  expect(await first).toEqual({ runId: "r2" });
  expect(await second).toEqual({ runId: "r2" });
  // Once it settled, running it again sends a request of its own; another run's request is its own at once.
  void rerun(run, { a: 1 });
  void rerun({ ...run, runId: "r9" }, { a: 1 });
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("a refusal settles on why no run started, and frees the run for another request", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({ code: "limit" }), { status: 429 })));
  const refused = { ...run, runId: "r3" };
  expect(await rerun(refused, {})).toEqual({ error: "limit" });
  expect(await rerun(refused, {})).toEqual({ error: "limit" });
});

test("an answer opens the run it started only while the run's page is in view", () => {
  expect(stillOn("r1", "#runs/r1")).toBe(true);
  expect(stillOn("r1", "#runs/r1/call-7")).toBe(true);
  expect(stillOn("r1", "#runs")).toBe(false);
  expect(stillOn("r1", "#runs/r2")).toBe(false);
  expect(stillOn("r1", "#tasks/s%2Froute")).toBe(false);
});
