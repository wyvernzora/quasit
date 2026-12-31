import { expect, it } from "vitest";

import type { RunMetadata } from "../../../../dist/durable/history/metadata.js";
import { classifiedRun } from "../../../../dist/durable/history/summary/run.js";
import { classifiedTally } from "../../../../dist/durable/history/summary/tally.js";

import { mark, metadata } from "./runs.js";

const hour = 3_600_000;
const to = Date.parse("2026-12-27T09:00:00.000Z");
const from = to - hour;
const iso = (time: number) => new Date(time).toISOString();

function figures(runs: RunMetadata[], asked = {}) {
  const facts = { stops: new Map([["asked", "operator"] as const]), skips: new Map([["skip", "running"]]) };
  const tally = classifiedTally({ window: "1h", ...asked }, to);
  for (const run of runs) {
    tally.add(classifiedRun(run, facts));
  }
  return tally.answer();
}

const none = {
  queued: 0,
  running: 0,
  stopping: 0,
  blocked: 0,
  succeeded: 0,
  skipped: 0,
  failed: 0,
  cancelled: 0,
  interrupted: 0,
};

it("counts each run of the window once under its own status, with only failed ones as failures", () => {
  const ended = (id: string, status: string, tookMs: number, more: Partial<RunMetadata> = {}) =>
    metadata(id, { status, createdAt: from, completedAt: from + tookMs, ...more });
  const { byStatus, runs, slices, durationMs } = figures([
    ended("good", "SUCCESS", 10),
    ended("skip", "SUCCESS", 9_000),
    ended("bad", "ERROR", 20),
    ended("asked", "CANCELLED", 30),
    ended("unknown", "CANCELLED", 40),
    ended("cut", "ERROR", 50, { interruption: mark }),
    metadata("endless", { status: "ERROR", createdAt: from, updatedAt: to }),
  ]);
  expect(byStatus).toEqual({ ...none, succeeded: 1, skipped: 1, failed: 3, cancelled: 1, interrupted: 1 });
  expect(runs).toBe(7);
  expect(slices[0]).toEqual({ from: iso(from), runs: 7, failed: 3 });
  expect(durationMs).toEqual({ median: 30, p95: 50 });
});

it("takes the window's start and leaves out its end", () => {
  const times = [from - hour - 1, from - hour, from - 1, from, to - 1, to];
  const answer = figures(times.map(createdAt => metadata(String(createdAt), { createdAt })));
  expect(answer).toMatchObject({ from: iso(from), to: iso(to), runs: 2, previousRuns: 2 });
  expect(answer.byStatus).toEqual({ ...none, succeeded: 2 });
});

it("counts the unfinished runs of any age by status, with the oldest of each", () => {
  const { active, byStatus } = figures([
    metadata("a", { status: "PENDING", createdAt: from }),
    metadata("b", { status: "PENDING", createdAt: 5 }),
    metadata("c", { status: "PENDING", createdAt: 4, interruption: mark }),
    metadata("d", { status: "DELAYED", createdAt: 3 }),
    metadata("e", { status: "ERROR", createdAt: 2, interruption: mark }),
  ]);
  expect(active).toEqual({
    queued: { count: 1, oldestCreatedAt: iso(3) },
    running: { count: 2, oldestCreatedAt: iso(5) },
    stopping: { count: 1, oldestCreatedAt: iso(4) },
    blocked: { count: 0 },
  });
  expect(byStatus).toEqual({ ...none, running: 1 });
});

it("counts only the runs that the filter keeps, active ones too", () => {
  const run = (id: string, task: string) => metadata(id, { status: "PENDING", createdAt: from, attributes: { task } });
  const { runs, byStatus, active } = figures([run("a", "echo"), run("b", "other")], { task: "echo" });
  expect({ runs, running: byStatus.running, active: active.running.count }).toEqual({ runs: 1, running: 1, active: 1 });
});
