import { afterEach, expect, test, vi } from "vitest";

import { typed } from "../../../src/draft/store.js";
import { addTest, refusalText, startTest, testsOf } from "../../../src/task/test-panel/store.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("tests are numbered on from the page's first, newest first, and only the last five are kept", () => {
  for (const runId of ["a", "b", "c", "d", "e", "f", "g"]) {
    addTest("t/keep", runId);
  }
  expect(testsOf("t/keep").map(({ n, runId }) => ({ n, runId }))).toEqual([
    { n: 7, runId: "g" },
    { n: 6, runId: "f" },
    { n: 5, runId: "e" },
    { n: 4, runId: "d" },
    { n: 3, runId: "c" },
  ]);
  expect(testsOf("t/other")).toEqual([]);
});

test("a second start while the first waits for its answer sends nothing", async () => {
  const waiting: (() => void)[] = [];
  const fetch = vi.fn(
    () =>
      new Promise<Response>(resolve => {
        waiting.push(() => {
          resolve(new Response(JSON.stringify({ runId: "r1" }), { status: 202 }));
        });
      }),
  );
  vi.stubGlobal("fetch", fetch);
  const first = startTest("t/once", { task: "t/once" });
  const second = startTest("t/once", { task: "t/once" });
  await vi.waitFor(() => {
    expect(waiting.length).toBeGreaterThan(0);
  });
  for (const release of waiting) {
    release();
  }
  expect(await first).toEqual({ runId: "r1" });
  expect(await second).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(testsOf("t/once")).toEqual([{ n: 1, runId: "r1", pinned: new Set() }]);
});

test("a started test keeps the targets pinned when it started", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({ runId: "r3" }), { status: 202 })));
  await startTest("t/pinned", { task: "t/pinned" }, new Set(["kv/get"]));
  expect(testsOf("t/pinned")).toEqual([{ n: 1, runId: "r3", pinned: new Set(["kv/get"]) }]);
});

test("a refused start keeps no test and lets the next one through", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({ code: "invalid" }), { status: 400 })));
  const refused = await startTest("t/refused", { task: "t/refused" });
  expect(refused && "error" in refused).toBe(true);
  expect(testsOf("t/refused")).toEqual([]);
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({ runId: "r2" }), { status: 202 })));
  expect(await startTest("t/refused", { task: "t/refused" })).toEqual({ runId: "r2" });
});

test("an answer with no run in it keeps no test, says one may have started and lets the next one through", async () => {
  const fetch = vi.fn(() => Promise.resolve(new Response("", { status: 202 })));
  vi.stubGlobal("fetch", fetch);
  const empty = await startTest("t/empty", { task: "t/empty" });
  expect(empty && "error" in empty && refusalText(empty.error, "t/empty")).toBe(
    "The server did not answer, so a run of empty may have started: look for it in Runs.",
  );
  expect(testsOf("t/empty")).toEqual([]);
  await startTest("t/empty", { task: "t/empty" });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("an answer that names no run keeps no test and says one may have started", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(Response.json({}, { status: 202 }))),
  );
  const unnamed = await startTest("t/unnamed", { task: "t/unnamed" });
  expect(unnamed && "error" in unnamed && refusalText(unnamed.error, "t/unnamed")).toBe(
    "The server did not answer, so a run of unnamed may have started: look for it in Runs.",
  );
  expect(testsOf("t/unnamed")).toEqual([]);
});

test("a test sends the draft's files as the page has them, unsent ones too; one with no changes sends none", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(new Response(JSON.stringify({ runId: "r" }), { status: 202 })),
  );
  vi.stubGlobal("fetch", fetch);
  typed("t/task.ts", "x", "x0");
  await startTest("t/draft", { task: "t/draft" });
  typed("t/task.ts", "x0", "x0");
  await startTest("t/draft", { task: "t/draft" });
  vi.useRealTimers();
  const bodies = fetch.mock.calls.map(([, init]) => JSON.parse(init?.body as string) as unknown);
  expect(bodies).toEqual([{ task: "t/draft", overlay: { "t/task.ts": "x" } }, { task: "t/draft" }]);
  expect(testsOf("t/draft").map(({ draft }) => draft)).toEqual([undefined, true]);
});
