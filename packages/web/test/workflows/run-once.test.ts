import { afterEach, expect, test, vi } from "vitest";

import { ApiError } from "../../src/api/client.js";
import { runningOnce, runOnce } from "../../src/workflows/run-once.js";
import { runOnceText } from "../../src/workflows/run-outcome.js";
import type { Workflow } from "../../src/settings/document.js";

const poll: Workflow = {
  id: "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11",
  name: "triage-new-tickets",
  task: "helpdesk/triage/triage-ticket",
  trigger: { source: "helpdesk/claim-tickets", every: 60 },
  enabled: true,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a run started reads as its short ID, the task's short name and the workflow's input", () => {
  expect(runOnceText({ runId: "7f3a91c2-0000-4000-8000-000000000000" }, poll)).toBe(
    "Started 7f3a91c2 of triage-ticket by hand, with triage-new-tickets’s input. The schedule is unchanged.",
  );
});

test("a poll that returned nothing says no run started", () => {
  expect(runOnceText({}, poll)).toBe(
    "Polled claim-tickets for triage-new-tickets. It returned nothing, so no run started. The schedule is unchanged.",
  );
});

/** The toast for the server's answer to running `poll` once, through the request `runOnce` sends. */
async function toast(status: number, body: unknown) {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify(body), { status })));
  return runOnceText(await runOnce(poll), poll);
}

test("each answer of the route reads as what came of it", async () => {
  const started =
    "Started 7f3a91c2 of triage-ticket by hand, with triage-new-tickets’s input. The schedule is unchanged.";
  const id = { runId: "7f3a91c2-0000-4000-8000-000000000000" };
  expect(await toast(202, id)).toBe(started);
  expect(await toast(201, id)).toBe(started);
  expect(await toast(200, {})).toBe(
    "Polled claim-tickets for triage-new-tickets. It returned nothing, so no run started. The schedule is unchanged.",
  );
  expect(await toast(404, { code: "not_found" })).toBe(
    "triage-new-tickets is no longer in the server's settings, so it did not run.",
  );
  expect(await toast(409, { code: "running" })).toBe(
    "triage-new-tickets is still running. Try again when its run has ended.",
  );
  const invalid = { code: "invalid", message: "Unknown task at /settings/workflows/0/task" };
  expect(await toast(409, invalid)).toBe("Unknown task at /settings/workflows/0/task");
  expect(await toast(409, { code: "conflict" })).toBe(
    "triage-new-tickets changed on the server while it was being run, so no run started. Try again.",
  );
  expect(await toast(502, { code: "poll_failed", error: "timeout" })).toBe(
    "Polled claim-tickets for triage-new-tickets, but the poll failed with timeout. No run started.",
  );
  expect(await toast(503, { code: "closed" })).toBe("The server is shutting down, so triage-new-tickets did not run.");
  expect(await toast(503, { code: "unavailable" })).toBe(
    "The server is unavailable right now, so triage-new-tickets did not run. Try again later.",
  );
});

test("an answer the page does not know says the workflow did not run", async () => {
  expect(await toast(418, { code: "teapot", message: "Short and stout" })).toBe(
    "triage-new-tickets did not run: teapot: Short and stout",
  );
});

test("no answer, cut off or past the deadline, says a run may have started and frees the button", async () => {
  const lost = "The server did not answer, so a run of triage-new-tickets may have started: look for it in Runs.";
  for (const error of [
    new TypeError("Failed to fetch"),
    new DOMException("The operation timed out.", "TimeoutError"),
  ]) {
    vi.stubGlobal("fetch", () => Promise.reject(error));
    expect(runOnceText(await runOnce(poll), poll)).toBe(lost);
    expect(runningOnce(poll.id)).toBe(false);
  }
});

test("a failed poll keeps the source's error code beside the refusal's", async () => {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(new Response(JSON.stringify({ code: "poll_failed", error: "tool" }), { status: 502 })),
  );
  const refused = await runOnce(poll);
  expect("error" in refused && refused.error).toEqual(new ApiError(502, "poll_failed", undefined, { error: "tool" }));
});

test("running once posts an empty JSON object to the workflow's route and settles on the answer or the refusal", async () => {
  const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ runId: "r-1" }), { status: 201 })));
  vi.stubGlobal("fetch", fetch);
  expect(await runOnce(poll)).toEqual({ runId: "r-1" });
  expect(fetch).toHaveBeenCalledWith("/workflows/0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
    signal: expect.any(AbortSignal) as AbortSignal,
  });
  fetch.mockResolvedValueOnce(new Response("{}", { status: 200 }));
  expect(await runOnce(poll)).toEqual({});
  fetch.mockResolvedValueOnce(new Response(JSON.stringify({ code: "running" }), { status: 409 }));
  const refused = await runOnce(poll);
  expect("error" in refused && refused.error).toEqual(new ApiError(409, "running", undefined));
});

test("pressing again while a request waits for its answer sends no second one", async () => {
  const { promise, resolve: answer } = Promise.withResolvers<Response>();
  const fetch = vi.fn(() => promise);
  vi.stubGlobal("fetch", fetch);
  const first = runOnce(poll);
  const second = runOnce(poll);
  expect(runningOnce(poll.id)).toBe(true);
  answer(new Response(JSON.stringify({ runId: "r-1" }), { status: 202 }));
  expect(await first).toEqual({ runId: "r-1" });
  expect(await second).toEqual({ runId: "r-1" });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(runningOnce(poll.id)).toBe(false);
  fetch.mockResolvedValueOnce(new Response("{}", { status: 200 }));
  expect(await runOnce(poll)).toEqual({});
  expect(fetch).toHaveBeenCalledTimes(2);
});
