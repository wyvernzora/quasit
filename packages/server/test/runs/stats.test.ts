import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { type Engine, type RunReader, type RunSummary, type TaskCatalog } from "@quasit/core";

import { apiApp } from "../../src/api/app.js";
import { heldResponse } from "../support/api-document.js";

const hour = 3_600_000;
/** The server's clock at every request, so the window ends here. */
const now = Date.parse("2026-12-27T09:00:00.000Z");
const dayAgo = now - 24 * hour;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

/** The API's app over a history of the summaries given. Reading a run answers a trace for any ID, `stats` too. */
function stubApp(summaries: RunSummary[]) {
  const reader: RunReader = {
    async *list() {
      for (const summary of summaries) {
        yield Promise.resolve(summary);
      }
    },
    read: runId => Promise.resolve({ runId, task: "echo", startedAt: 1, status: "succeeded", events: [] }),
  };
  const app = apiApp(
    {
      engine: {} as Engine,
      tasks: {} as TaskCatalog,
      reader,
      notifier: { send: vi.fn(), watch: vi.fn() },
      log: vi.fn(),
      track: () => undefined,
      maxBytes: () => 64,
      tokens: () => Promise.resolve([]),
      contracts: () => Promise.resolve({ tools: [], unreachable: [], unusable: [] }),
    },
    () => true,
  );
  return async (query: string, method = "GET") => {
    const headers = { host: "localhost", "content-type": "application/json" };
    const response = await heldResponse(
      method,
      "/runs/stats" + query,
      await app.request("/runs/stats" + query, { method, headers }),
    );
    const text = await response.text();
    return { status: response.status, allow: response.headers.get("allow"), json: text && (JSON.parse(text) as Stats) };
  };
}

interface Stats {
  from: string;
  to: string;
  runs: number;
  previousRuns: number;
  byStatus: Record<string, number>;
  durationMs?: { median: number; p95: number };
  slices: { from: string; runs: number; failed: number }[];
  running: { count: number; oldestStartedAt?: string };
}

let count = 0;
const run = (startedAt: number, more: Partial<RunSummary> = {}): RunSummary => ({
  runId: `run-${String((count += 1))}`,
  task: "echo",
  startedAt,
  status: "running",
  ...more,
});

const stats = async (ask: ReturnType<typeof stubApp>, query = "") => {
  const got = await ask(query);
  expect(got.status).toBe(200);
  return got.json as Stats;
};

test("counts the runs that started in the last 24 hours by default, one at its start and none at its end", async () => {
  const ask = stubApp([
    run(dayAgo),
    run(now - 1),
    run(now),
    run(now + hour),
    run(dayAgo - 1),
    run(dayAgo - 24 * hour),
    run(dayAgo - 24 * hour - 1),
  ]);
  const answer = await stats(ask);
  expect(answer).toMatchObject({
    from: "2026-12-26T09:00:00.000Z",
    to: "2026-12-27T09:00:00.000Z",
    runs: 2,
    previousRuns: 2,
  });
  expect(await stats(ask, "?window=24h")).toEqual(answer);
});

test.each([
  ["1h", hour, 12, 5 * 60_000],
  ["24h", 24 * hour, 24, hour],
  ["7d", 7 * 24 * hour, 7, 24 * hour],
  ["30d", 30 * 24 * hour, 30, 24 * hour],
])(
  "answers the window of %s, %i ms long, in %i equal slices of %i ms ending at the request, oldest first",
  async (window, ms, n, length) => {
    const from = now - ms;
    const ask = stubApp([run(from), run(from - 1), run(from - ms), run(from - ms - 1), run(now - 1)]);
    const answer = await stats(ask, "?window=" + window);
    expect(answer).toMatchObject({ from: new Date(from).toISOString(), runs: 2, previousRuns: 2 });
    expect(answer.slices.map(slice => slice.from)).toEqual(
      Array.from({ length: n }, (_, index) => new Date(from + index * length).toISOString()),
    );
    expect(n * length).toBe(ms);
    expect([answer.slices[0]?.runs, answer.slices.at(-1)?.runs]).toEqual([1, 1]);
  },
);

test.each([
  ["24h", "2026-12-26T09:17:30.000Z", "2026-12-27T08:17:30.000Z"],
  ["1h", "2026-12-27T08:17:30.000Z", "2026-12-27T09:12:30.000Z"],
])("ends the window of %s at the request's own time, off every hour and slice boundary", async (window, from, last) => {
  const at = Date.parse("2026-12-27T09:17:30.000Z");
  vi.setSystemTime(at);
  // Started after the hour the request falls in began, in the last slice of either window.
  const answer = await stats(stubApp([run(at - 2 * 60_000)]), "?window=" + window);
  expect(answer).toMatchObject({ from, to: "2026-12-27T09:17:30.000Z", runs: 1 });
  expect([answer.slices[0]?.from, answer.slices.at(-1)?.from]).toEqual([from, last]);
  expect(answer.slices.at(-1)?.runs).toBe(1);
});

test("puts a run on a slice boundary of the hour's window in the later slice", async () => {
  const from = now - hour;
  const slice = 5 * 60_000;
  const answer = await stats(
    stubApp([run(from + slice - 1, { status: "failed" }), run(from + slice, { status: "failed" }), run(from + slice)]),
    "?window=1h",
  );
  expect(answer.slices.slice(0, 2)).toEqual([
    { from: "2026-12-27T08:00:00.000Z", runs: 1, failed: 1 },
    { from: "2026-12-27T08:05:00.000Z", runs: 2, failed: 1 },
  ]);
});

test("counts every run still running whatever its start, under the filters, and names the oldest start", async () => {
  const workflow = { id: "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11", name: "tickets-quick" };
  const ask = stubApp([
    run(now - 1, { task: "a" }),
    run(dayAgo - 50 * 24 * hour, { task: "a", workflow }),
    run(dayAgo - 3 * hour, { task: "b", test: true }),
    run(now - 10 * 24 * hour, { task: "a", status: "succeeded", endedAt: now }),
    run(now - 20 * 24 * hour, { task: "b", status: "interrupted" }),
  ]);
  const running = async (query: string) => (await stats(ask, "?" + query)).running;
  const at = (ms: number) => new Date(ms).toISOString();
  expect(await running("window=1h")).toEqual({ count: 3, oldestStartedAt: at(dayAgo - 50 * 24 * hour) });
  expect((await stats(ask, "?window=1h")).byStatus.running).toBe(1);
  expect(await running("task=b")).toEqual({ count: 1, oldestStartedAt: at(dayAgo - 3 * hour) });
  expect(await running("test=false")).toEqual({ count: 2, oldestStartedAt: at(dayAgo - 50 * 24 * hour) });
  expect(await running("test=true")).toEqual({ count: 1, oldestStartedAt: at(dayAgo - 3 * hour) });
  expect(await running("workflow=" + workflow.id)).toEqual({ count: 1, oldestStartedAt: at(dayAgo - 50 * 24 * hour) });
  expect(await running("task=a&test=false")).toEqual({ count: 2, oldestStartedAt: at(dayAgo - 50 * 24 * hour) });
  expect(await running("task=c")).toEqual({ count: 0 });
});

test("counts each status, and holds all five when history is empty, with no durations", async () => {
  const empty = await stats(stubApp([]));
  expect(empty).toEqual({
    from: "2026-12-26T09:00:00.000Z",
    to: "2026-12-27T09:00:00.000Z",
    runs: 0,
    previousRuns: 0,
    byStatus: { succeeded: 0, failed: 0, cancelled: 0, running: 0, interrupted: 0 },
    slices: Array.from({ length: 24 }, (_, index) => ({
      from: new Date(dayAgo + index * hour).toISOString(),
      runs: 0,
      failed: 0,
    })),
    running: { count: 0 },
  });
  const statuses = { succeeded: 3, failed: 2, cancelled: 1, running: 4, interrupted: 5 };
  const runs = Object.entries(statuses).flatMap(([status, times]) =>
    Array.from({ length: times }, () => run(now - hour, { status: status as RunSummary["status"] })),
  );
  expect((await stats(stubApp(runs))).byStatus).toEqual(statuses);
});

test("keeps only the runs of the task, the workflow and the kind asked for, each alone and together", async () => {
  const workflow = { id: "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11", name: "tickets-quick" };
  const at = now - hour;
  const ask = stubApp([
    run(at, { task: "a" }),
    run(at, { task: "a", test: true }),
    run(at, { task: "a", workflow }),
    run(at, { task: "b", workflow: { ...workflow, name: "renamed" } }),
    run(at, { task: "b", test: true }),
    run(at, { task: "ab" }),
    run(at - 24 * hour, { task: "a", workflow }),
  ]);
  const counted = async (query: string) => {
    const { runs, previousRuns } = await stats(ask, "?" + query);
    return [runs, previousRuns];
  };
  expect(await counted("")).toEqual([6, 1]);
  expect(await counted("task=a")).toEqual([3, 1]);
  expect(await counted("test=true")).toEqual([2, 0]);
  expect(await counted("test=false")).toEqual([4, 1]);
  expect(await counted("workflow=" + workflow.id)).toEqual([2, 1]);
  expect(await counted("workflow=tickets-quick")).toEqual([0, 0]);
  expect(await counted("task=a&test=false")).toEqual([2, 1]);
  expect(await counted("task=b&workflow=" + workflow.id)).toEqual([1, 0]);
  expect(await counted("task=a&test=false&workflow=" + workflow.id + "&window=1h")).toEqual([1, 0]);
  expect(await counted("task=a&test=false&workflow=" + workflow.id + "&window=7d")).toEqual([2, 0]);
});

test("keeps only the runs of the origin asked for, alone and together with the task and the kind", async () => {
  const at = now - hour;
  const ask = stubApp([
    run(at, { task: "a", origin: "request" }),
    run(at, { task: "a", origin: "request", test: true }),
    run(at, { task: "b", origin: "request" }),
    run(at, { task: "a", origin: "trigger" }),
    run(at, { task: "notify", origin: "failure", failedRun: "run-1" }),
    run(at),
    run(at - 24 * hour, { task: "a", origin: "trigger" }),
  ]);
  const counted = async (query: string) => {
    const { runs, previousRuns } = await stats(ask, "?" + query);
    return [runs, previousRuns];
  };
  expect(await counted("origin=request")).toEqual([3, 0]);
  expect(await counted("origin=trigger")).toEqual([1, 1]);
  expect(await counted("origin=failure")).toEqual([1, 0]);
  expect(await counted("origin=request&task=a")).toEqual([2, 0]);
  expect(await counted("origin=request&test=true")).toEqual([1, 0]);
  expect(await counted("origin=request&task=a&test=false")).toEqual([1, 0]);
  expect(await counted("origin=trigger&task=a&window=7d")).toEqual([2, 0]);
  expect(await counted("origin=failure&task=a")).toEqual([0, 0]);
});

const allowed = "must be equal to one of the allowed values";
const once = "must be string";

test.each([
  ["?window=90d", "query/window " + allowed],
  ["?window=30D", "query/window " + allowed],
  ["?window=24H", "query/window " + allowed],
  ["?window=", "query/window " + allowed],
  ["?window=1h&window=1h", "query/window " + once],
  ["?task=", "query/task must NOT have fewer than 1 characters"],
  ["?task=a&task=a", "query/task " + once],
  ["?test=yes", "query/test " + allowed],
  ["?test=true&test=true", "query/test " + once],
  ["?workflow=", "query/workflow must NOT have fewer than 1 characters"],
  ["?origin=", "query/origin " + allowed],
  ["?origin=bogus", "query/origin " + allowed],
  ["?origin=Failure", "query/origin " + allowed],
  ["?origin=trigger&origin=trigger", "query/origin " + once],
  ["?origin=request&origin=failure", "query/origin " + once],
])("answers %s with 400 invalid and the rule it breaks", async (query, message) => {
  const got = await stubApp([run(now - 1)])(query);
  expect({ status: got.status, json: got.json }).toEqual({ status: 400, json: { code: "invalid", message } });
});

test("ignores a parameter it does not know, as GET /runs does", async () => {
  const ask = stubApp([run(now - 1, { status: "failed" })]);
  expect(await stats(ask, "?status=succeeded&limit=0")).toEqual(await stats(ask));
});

test("gives the median and the 95th percentile of the ended runs' durations by nearest rank", async () => {
  // Twenty durations, 10 to 200 ms. Nearest rank is ceil(p * n): the median is the 10th, ceil(0.5 * 20) = 10, 100 ms;
  // the 95th percentile is the 19th, ceil(0.95 * 20) = 19, 190 ms. Running and interrupted runs have no duration.
  const twenty = Array.from({ length: 20 }, (_, index) => (((index * 7) % 20) + 1) * 10);
  const ended = twenty.map(ms => run(now - hour, { status: "succeeded", endedAt: now - hour + ms }));
  const open = [run(now - hour), run(now - hour, { status: "interrupted" })];
  expect((await stats(stubApp([...ended, ...open]))).durationMs).toEqual({ median: 100, p95: 190 });
  // Five durations, 1 to 5 ms: the median is the 3rd, ceil(0.5 * 5) = 3, 3 ms; the 95th percentile is the 5th,
  // ceil(0.95 * 5) = 5, 5 ms. A run that ended after the window's end still counts, by its start.
  const five = [5, 1, 4, 2, 3].map(ms => run(now - 1, { status: "failed", endedAt: now - 1 + ms }));
  expect((await stats(stubApp(five))).durationMs).toEqual({ median: 3, p95: 5 });
  // Eleven durations, 10 to 110 ms, where rounding would take a lower rank: the median is the 6th, ceil(0.5 * 11) = 6,
  // 60 ms; the 95th percentile is the 11th, ceil(0.95 * 11) = 11, 110 ms, where round(0.95 * 11) = 10 would give 100 ms.
  const eleven = [3, 11, 1, 9, 5, 7, 2, 10, 4, 8, 6].map(n =>
    run(now - hour, { status: "succeeded", endedAt: now - hour + n * 10 }),
  );
  expect((await stats(stubApp(eleven))).durationMs).toEqual({ median: 60, p95: 110 });
  // The durations of the previous window are not counted.
  const earlier = run(dayAgo - 1, { status: "succeeded", endedAt: dayAgo + 1_000 });
  expect((await stats(stubApp([earlier, ...five]))).durationMs).toEqual({ median: 3, p95: 5 });
});

test("leaves durationMs out when no counted run has ended", async () => {
  const answer = await stats(
    stubApp([
      run(now - 1),
      run(now - 1, { status: "interrupted" }),
      run(dayAgo - 1, { status: "succeeded", endedAt: dayAgo }),
    ]),
  );
  expect(answer.runs).toBe(2);
  expect(Object.keys(answer)).not.toContain("durationMs");
});

test("puts a run on a slice boundary in the later slice, and counts failed runs in their slice", async () => {
  const answer = await stats(
    stubApp([
      run(dayAgo + hour - 1, { status: "failed" }),
      run(dayAgo + hour, { status: "failed" }),
      run(dayAgo + hour),
      run(dayAgo + 2 * hour, { status: "succeeded" }),
      run(now - 1, { status: "failed" }),
    ]),
  );
  expect(answer.slices).toHaveLength(24);
  expect(answer.slices.slice(0, 3)).toEqual([
    { from: "2026-12-26T09:00:00.000Z", runs: 1, failed: 1 },
    { from: "2026-12-26T10:00:00.000Z", runs: 2, failed: 1 },
    { from: "2026-12-26T11:00:00.000Z", runs: 1, failed: 0 },
  ]);
  expect(answer.slices.at(-1)).toEqual({ from: "2026-12-27T08:00:00.000Z", runs: 1, failed: 1 });
  expect(answer.slices.slice(3, -1).every(slice => slice.runs === 0)).toBe(true);
});

test("answers GET /runs/stats with the figures and never as a run, and another method with 405", async () => {
  const ask = stubApp([run(now - 1)]);
  const got = await ask("");
  expect(got.status).toBe(200);
  expect(Object.keys(got.json)).not.toContain("run");
  expect(got.json).toMatchObject({ runs: 1 });
  expect(await ask("", "HEAD")).toMatchObject({ status: 200, json: "" });
  expect(await ask("", "POST")).toMatchObject({ status: 405, allow: "GET, HEAD" });
});
