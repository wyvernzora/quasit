import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import * as api from "@quasit/api";

import { ApiError, describe, unanswered, via } from "../../src/api/client.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("a request goes to the page's own origin, with the path, the query and the body the operation built", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => Promise.resolve(Response.json({})));
  vi.stubGlobal("fetch", fetch);
  await api.listSavedRuns({ taskId: "a/b", limit: 2 }, { via });
  await api.lookupReceipt({ requestId: "q1" }, { via });
  const signal = expect.any(AbortSignal) as AbortSignal;
  const headers = { "Content-Type": "application/json" };
  expect(fetch.mock.calls).toEqual([
    ["/v2/runs?taskId=a%2Fb&limit=2", { method: "GET", signal }],
    ["/v2/receipts/lookup", { method: "POST", headers, body: '{"requestId":"q1"}', signal }],
  ]);
});

test("a body that stops arriving at the deadline fails the read, though the answer was OK", async () => {
  const timedOut = new DOMException("The operation timed out.", "TimeoutError");
  const response = { ok: true, status: 200, json: () => Promise.reject(timedOut) } as unknown as Response;
  vi.stubGlobal("fetch", () => Promise.resolve(response));
  const failure = await api.listSavedRuns({}, { via }).then(
    () => "answered",
    (error: unknown) => describe(error),
  );
  expect(failure).toBe("The operation timed out.");
});

test.each([
  ["a code alone", new ApiError(503, "unavailable", undefined), "The server cannot do this now."],
  ["a code that is not known", new ApiError(418, "teapot", undefined), "teapot"],
  [
    "what a proxy answered",
    new ApiError(502, "internal", undefined),
    "The answer did not come from the server (status 502).",
  ],
  ["a message", new ApiError(409, "conflict", "Moved"), "conflict: Moved"],
])("a failure with %s is told in words where there are some", (_, error, text) => {
  expect(describe(error)).toBe(text);
});

test("an empty body reads as nothing when OK, and as a refusal coded internal when refused", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response("", { status: 200 })));
  await expect(api.listSavedRuns({}, { via })).resolves.toBeUndefined();
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(null, { status: 204 })));
  await expect(api.readSavedRun("r1", { via })).resolves.toBeUndefined();
  vi.stubGlobal("fetch", () => Promise.resolve(new Response("", { status: 503 })));
  const refused = await api.listSavedRuns({}, { via }).catch((error: unknown) => error);
  expect(refused).toBeInstanceOf(ApiError);
  expect(refused).toMatchObject({ status: 503, code: "internal", message: "internal" });
});

test("a refusal keeps what its body held beside the code and the message", async () => {
  const body = { code: "stale", message: "Moved", paths: ["tasks/a/task.ts"] };
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json(body, { status: 409 })));
  const refused = await api.lookupReceipt({ requestId: "q1" }, { via }).catch((error: unknown) => error);
  expect(refused).toMatchObject({ code: "stale", message: "Moved", details: { paths: ["tasks/a/task.ts"] } });
});

/** A clock the test moves: the deadline's signal aborts when the fake timers pass its time. */
function fakeDeadline() {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => {
    const deadline = new AbortController();
    setTimeout(() => {
      deadline.abort(new DOMException("The operation timed out.", "TimeoutError"));
    }, ms);
    return deadline.signal;
  });
}

/** A server that takes `ms` to answer `body`, or never answers without `ms`; the request settles early on its signal. */
function server(ms?: number, body = "{}") {
  vi.stubGlobal("fetch", (_path: string, init?: RequestInit) => {
    return new Promise<Response>((resolve, reject) => {
      if (ms !== undefined) {
        setTimeout(() => {
          resolve(new Response(body, { status: 200 }));
        }, ms);
      }
      init?.signal?.addEventListener("abort", () => {
        reject(init.signal?.reason as Error);
      });
    });
  });
}

test("a request the server never answers fails at the 70-second deadline, as a failure with no answer", async () => {
  fakeDeadline();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  server();
  for (const request of [
    () => api.listSavedRuns({}, { via }),
    () => api.lookupReceipt({ requestId: "q1" }, { via }),
    () => api.readSavedRun("r1", { via }),
  ]) {
    const settled = request().then(
      () => "answered",
      (error: unknown) => (unanswered(error) ? "no answer: " + describe(error) : "refused"),
    );
    let outcome: string | undefined;
    void settled.then(value => (outcome = value));
    await vi.advanceTimersByTimeAsync(69_999);
    expect(outcome).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBe("no answer: The operation timed out.");
  }
});

test("a request ends when who asked for it ends it, with their reason", async () => {
  server();
  const end = new AbortController();
  const asked = api.listSavedRuns({}, { via, signal: end.signal });
  end.abort(new Error("Not wanted"));
  await expect(asked).rejects.toThrow("Not wanted");
});

test("a write answered before the deadline settles on its answer, and a refusal is no failure without an answer", async () => {
  fakeDeadline();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  server(29_000, JSON.stringify({ runId: "r-1" }));
  const answered = api.lookupReceipt({ requestId: "q1" }, { via });
  await vi.advanceTimersByTimeAsync(29_000);
  await expect(answered).resolves.toEqual({ runId: "r-1" });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(unanswered(new ApiError(409, "conflict", undefined))).toBe(false);
});
