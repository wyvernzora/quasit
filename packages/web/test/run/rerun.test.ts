import { afterEach, expect, test, vi } from "vitest";

import type { RunSummary } from "../../src/api/client.js";
import { failureOf, rerun, stillOn } from "../../src/run/rerun.js";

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

test("no answer settles on that a run may have started, and frees the run for another request", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")));
  const lost = { ...run, runId: "r4" };
  expect(await rerun(lost, {})).toEqual({ unanswered: true });
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({ runId: "r5" }), { status: 202 })));
  expect(await rerun(lost, {})).toEqual({ runId: "r5" });
});

test("what the last request to run a run again failed with is kept by run, and goes when the next request starts", async () => {
  const kept = { ...run, runId: "r6", task: "support/route" };
  vi.stubGlobal("fetch", () => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")));
  await rerun(kept, {});
  expect(failureOf("r6")).toBe("The server did not answer, so a run of route may have started: look for it in Runs.");
  expect(failureOf("r1")).toBeUndefined();
  const refusal = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", () => refusal.promise);
  const again = rerun(kept, {});
  expect(failureOf("r6")).toBeUndefined();
  refusal.resolve(new Response(JSON.stringify({ code: "limit" }), { status: 429 }));
  await again;
  expect(failureOf("r6")).toBe("The run could not be started again: limit");
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({ runId: "r7" }), { status: 202 })));
  await rerun(kept, {});
  expect(failureOf("r6")).toBeUndefined();
});

test("an answer with no run in it settles on that a run may have started, and frees the run for another request", async () => {
  const fetch = vi.fn(() => Promise.resolve(new Response("", { status: 202 })));
  vi.stubGlobal("fetch", fetch);
  const empty = { ...run, runId: "r8", task: "support/route" };
  expect(await rerun(empty, {})).toEqual({ unanswered: true });
  expect(failureOf("r8")).toBe("The server did not answer, so a run of route may have started: look for it in Runs.");
  await rerun(empty, {});
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("an answer that names no run settles on that a run may have started", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json({}, { status: 202 })));
  const unnamed = { ...run, runId: "r10", task: "support/route" };
  expect(await rerun(unnamed, {})).toEqual({ unanswered: true });
  expect(failureOf("r10")).toBe("The server did not answer, so a run of route may have started: look for it in Runs.");
});

test("an answer opens the run it started only while the run's page is in view", () => {
  expect(stillOn("r1", "#runs/r1")).toBe(true);
  expect(stillOn("r1", "#runs/r1/call-7")).toBe(true);
  expect(stillOn("r1", "#runs")).toBe(false);
  expect(stillOn("r1", "#runs/r2")).toBe(false);
  expect(stillOn("r1", "#tasks/s%2Froute")).toBe(false);
});
