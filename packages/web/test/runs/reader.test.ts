import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { SavedRun, SavedRunPage } from "@quasit/api/internal";

import { type Listed, RunReader } from "../../src/runs/reader.js";

const refreshMs = 3_000;

/** A run with this ID, older the later its letter or number comes. */
const run = (runId: string, status: SavedRun["status"] = "skipped"): SavedRun => ({
  ...{ runId, status, rawStatus: "", createdAt: -runId.charCodeAt(0) },
});
/** As many as a list shows at first, each a millisecond older than the one before. */
const manyRuns = (count: number, newest = 0) =>
  Array.from({ length: count }, (_, index) => ({ ...run(`n${String(index)}`), createdAt: newest - index }));

interface Server {
  /** What each place of the list is answered with, by the `after` of the request. */
  pages: Record<string, SavedRunPage | Promise<SavedRunPage>>;
  readonly asked: string[];
  readonly limits: number[];
  /** That of the last request. */
  signal?: AbortSignal;
}

function serverOf(pages: Server["pages"]): Server {
  const server: Server = { pages, asked: [], limits: [] };
  vi.stubGlobal("fetch", async (path: string, { signal }: { readonly signal: AbortSignal }) => {
    const query = new URL(path, "http://here").searchParams;
    const after = query.get("after") ?? "";
    server.asked.push(after);
    server.limits.push(Number(query.get("limit")));
    server.signal = signal;
    const page = await Promise.race([server.pages[after], ended(signal)]);
    return Response.json(page, { status: page ? 200 : 500 });
  });
  return server;
}

const ended = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => {
      reject(signal.reason as Error);
    });
  });

/** A list as it is followed, with all that it told of itself. */
function followed(ms = refreshMs) {
  const told: Listed[] = [];
  const reader = new RunReader({}, listed => told.push(listed));
  const stop = reader.follow(ms);
  const ids = () =>
    told
      .at(-1)
      ?.found?.runs.map(({ runId }) => runId)
      .join("");
  return { told, reader, stop, ids };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { visibilityState: "visible" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("what each request finds is shown at once, and after three the list goes on only when asked to", async () => {
  const server = serverOf({
    ...{ "": { runs: [run("a")], next: "1" }, 1: { runs: [], next: "2" }, 2: { runs: [run("b")], next: "3" } },
    3: { runs: [run("c")] },
  });
  const { told, reader, ids } = followed();
  await vi.advanceTimersByTimeAsync(0);
  expect(told.map(({ found, isLooking }) => [found?.runs.length, isLooking ?? false])).toEqual([
    ...[
      [1, true],
      [1, true],
      [2, true],
    ],
    [2, false],
  ]);
  expect(told.at(-1)?.found?.next).toBe("3");
  reader.readBack();
  await vi.advanceTimersByTimeAsync(0);
  expect(ids()).toBe("abc");
  expect(told.at(-1)?.found).not.toHaveProperty("next");
  expect(server.asked).toEqual(["", "1", "2", "3"]);
});

test("a list is read again an interval after the read before has ended, and a read nobody wants is ended", async () => {
  const server = serverOf({ "": { runs: [] } });
  const { stop, told } = followed();
  await vi.advanceTimersByTimeAsync(0);
  const slow = Promise.withResolvers<SavedRunPage>();
  server.pages = { "": slow.promise };
  await vi.advanceTimersByTimeAsync(3 * refreshMs);
  expect(server.asked).toHaveLength(2);
  slow.resolve({ runs: [] });
  await vi.advanceTimersByTimeAsync(refreshMs - 1);
  expect(server.asked).toHaveLength(2);
  server.pages = { "": new Promise(() => undefined) };
  await vi.advanceTimersByTimeAsync(1);
  expect(server.asked).toHaveLength(3);
  const before = told.length;
  stop();
  expect(server.signal?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(2 * refreshMs);
  expect(server.asked).toHaveLength(3);
  expect(told).toHaveLength(before);
});

test("what is shown is read again from the beginning, as many runs as are shown, with the cursor of that", async () => {
  const older = manyRuns(10, -50);
  const server = serverOf({ "": { runs: manyRuns(50), next: "1" }, 1: { runs: older, next: "2" }, 2: { runs: [] } });
  const { told, reader } = followed();
  await vi.advanceTimersByTimeAsync(0);
  reader.readBack();
  expect(told.at(-1)).toMatchObject({ found: { runs: manyRuns(50) }, isLooking: true });
  await vi.advanceTimersByTimeAsync(0);
  const answer = { runs: manyRuns(60, 7), next: "3" };
  server.pages = { "": answer };
  server.limits.length = 0;
  await vi.advanceTimersByTimeAsync(2 * refreshMs);
  expect(told.at(-1)?.found).toMatchObject(answer);
  expect(server.limits).toEqual([60, 60]);
  server.pages = { "": { runs: [run("a")] } };
  await vi.advanceTimersByTimeAsync(2 * refreshMs);
  expect(told.at(-1)?.found?.runs).toEqual([run("a")]);
  expect(server.limits).toEqual([60, 60, 60, 50]);
});

test("a list is read again with no more requests than it took, and what they miss is found when asked to", async () => {
  const empty = { 1: { runs: [], next: "2" }, 2: { runs: [], next: "3" } };
  const server = serverOf({ "": { runs: [], next: "1" }, 1: { runs: [], next: "2" }, 2: { runs: [run("z")] } });
  const { ids, reader } = followed();
  await vi.advanceTimersByTimeAsync(0);
  expect(ids()).toBe("z");
  // One request is enough for a while.
  server.pages = { "": { runs: [run("z")] } };
  await vi.advanceTimersByTimeAsync(refreshMs);
  server.pages = { "": { runs: [run("a")], next: "1" }, ...empty, 3: { runs: [run("z")] } };
  server.asked.length = 0;
  await vi.advanceTimersByTimeAsync(2 * refreshMs);
  expect([ids(), server.asked]).toEqual(["a", ["", "1", "2", "", "1", "2"]]);
  reader.readBack();
  await vi.advanceTimersByTimeAsync(0);
  expect(ids()).toBe("az");
});

test("a request that fails leaves what was found before it", async () => {
  serverOf({ "": { runs: [run("a")], next: "1" } });
  const { ids, told } = followed();
  await vi.advanceTimersByTimeAsync(0);
  expect(ids()).toBe("a");
  expect(told.at(-1)?.error).toBeDefined();
});
