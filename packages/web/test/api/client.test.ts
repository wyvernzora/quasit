import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { ApiError, describe, get, post, put, unanswered } from "../../src/api/client.js";
import { runPath } from "../../src/api/paths.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("a run's path escapes its ID as one segment, so a slash in it cannot reach another route", () => {
  expect(runPath("3490d2f2-6c7a")).toBe("/runs/3490d2f2-6c7a");
  expect(runPath("a/source/b")).toBe("/runs/a%2Fsource%2Fb");
});

test("a request waits past the 60 seconds the server gives a check or a read of the workspace", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json({ ok: true })));
  await post("/check", {});
  await get("/tasks");
  expect(timeout.mock.calls).toEqual([[70_000], [70_000]]);
});

test("a read the server does not answer within 70 seconds fails like any other failed read", async () => {
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
  // A server that never answers: the request settles only when its signal aborts.
  vi.stubGlobal("fetch", (_path: string, init?: RequestInit) => {
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("The operation timed out.", "TimeoutError"));
      });
    });
  });
  const read = get("/runs");
  expect(timeout).toHaveBeenCalledWith(70_000);
  deadline.abort();
  const failure = await read.then(
    () => "answered",
    (error: unknown) => describe(error),
  );
  expect(failure).toBe("The operation timed out.");
});

test("a body that stops arriving at the deadline fails the read, though the answer was OK", async () => {
  const timedOut = new DOMException("The operation timed out.", "TimeoutError");
  const response = { ok: true, status: 200, json: () => Promise.reject(timedOut) } as unknown as Response;
  vi.stubGlobal("fetch", () => Promise.resolve(response));
  const failure = await get("/runs").then(
    () => "answered",
    (error: unknown) => describe(error),
  );
  expect(failure).toBe("The operation timed out.");
});

test("an empty body reads as nothing when OK, and as a refusal coded internal when refused", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response("", { status: 200 })));
  await expect(get("/runs")).resolves.toBeUndefined();
  vi.stubGlobal("fetch", () => Promise.resolve(new Response("", { status: 503 })));
  const refused = await get("/runs").catch((error: unknown) => error);
  expect(refused).toBeInstanceOf(ApiError);
  expect(refused).toMatchObject({ status: 503, code: "internal", message: "internal" });
});

test("a refusal keeps what its body held beside the code and the message", async () => {
  const body = { code: "stale", message: "Moved", paths: ["tasks/a/task.ts"] };
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json(body, { status: 409 })));
  const refused = await post("/draft/publish", {}).catch((error: unknown) => error);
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

test("a write the server never answers fails at the 70-second deadline, as a failure with no answer", async () => {
  fakeDeadline();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  server();
  for (const write of [() => post("/runs", {}), () => put("/settings", {})]) {
    const settled = write().then(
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

test("a write answered before the deadline settles on its answer, and a refusal is no failure without an answer", async () => {
  fakeDeadline();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  server(29_000, JSON.stringify({ runId: "r-1" }));
  const answered = post<{ runId: string }>("/runs", {});
  await vi.advanceTimersByTimeAsync(29_000);
  await expect(answered).resolves.toEqual({ runId: "r-1" });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(unanswered(new ApiError(409, "conflict", undefined))).toBe(false);
});
