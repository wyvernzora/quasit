import { afterEach, expect, test, vi } from "vitest";

import { ApiError, describe, get } from "../src/api.js";
import { runPath } from "../src/api-path.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("a run's path escapes its ID as one segment, so a slash in it cannot reach another route", () => {
  expect(runPath("3490d2f2-6c7a")).toBe("/runs/3490d2f2-6c7a");
  expect(runPath("a/source/b")).toBe("/runs/a%2Fsource%2Fb");
});

test("a read the server does not answer within 30 seconds fails like any other failed read", async () => {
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
  expect(timeout).toHaveBeenCalledWith(30_000);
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
