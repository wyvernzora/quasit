import { once } from "node:events";
import { setImmediate as nextTurn } from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vitest";

import type { CheckJob } from "../../../src/saved/check/job.js";
import { preparer, startedProcesses } from "../../support/processes.js";
import { testOf } from "../../support/saved/subjects.js";
import { selection } from "../../support/saved/selections.js";
import { stored } from "../../support/saved/stored-task.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const scripted = new URL("../../support/saved/preparing-process.ts", import.meta.url);

/** A check of two tasks, before which the scripted process does what `doing` says. */
function job(doing = "fine"): CheckJob {
  const { subject, ...sent } = selection({ tasks: { a: {}, b: {} } });
  return { ...sent, subject: { ...subject, snapshotId: doing } };
}

const checked = { state: "checked", attemptId: "attempt", report: { tasks: [{ taskId: "a" }, { taskId: "b" }] } };
const unavailable = (reason: string) => ({ state: "unavailable", attemptId: "attempt", reason });

it("one process prepares and checks, each in its turn", async () => {
  const { log } = startedProcesses();
  const tasks = preparer();
  expect(await tasks.prepare(stored({}))).toMatchObject({ state: "prepared" });
  expect(await tasks.check(job())).toMatchObject(checked);
  expect(await tasks.prepare(stored({}))).toMatchObject({ state: "prepared" });
  expect(await tasks.check(job())).toMatchObject(checked);
  expect(log).toEqual(["start 1"]);
});

it.each([
  ["throw secret", "failed"],
  ["garble", "malformed_answer"],
  ["exhaust", "out_of_memory"],
])("a check that fails says nothing of the selection, and the next one passes: %s", async (doing, reason) => {
  const { log } = startedProcesses();
  const tasks = preparer({ entry: scripted, limits: { memoryMb: 128 } });
  expect(await tasks.check(job(doing))).toEqual(unavailable(reason));
  expect(log).toEqual(["start 1", "end 1"]);
  expect(await tasks.prepare(stored({ source: "fine" }))).toMatchObject({ state: "prepared" });
  expect(await tasks.check(job())).toMatchObject(checked);
  expect(log).toEqual(["start 1", "end 1", "start 2"]);
});

it("a check that never ends is stopped when its time is over, and all else is refused meanwhile", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  const { log, last } = startedProcesses();
  const tasks = preparer({ entry: scripted });
  const begun = once(process, "SIGUSR2");
  const result = tasks.check(job("loop"));
  await begun;
  vi.advanceTimersByTime(29_999);
  expect(await tasks.check(job())).toEqual(unavailable("busy"));
  expect(await tasks.prepare(stored({ source: "fine" }))).toEqual({ state: "busy" });
  expect(last().killed).toBe(false);
  vi.advanceTimersByTime(1);
  await nextTurn();
  expect(await result).toEqual(unavailable("timeout"));
  expect(log).toEqual(["start 1", "end 1"]);
});

it("a process that is killed during a check is replaced", async () => {
  const { log, last } = startedProcesses();
  const tasks = preparer({ entry: scripted });
  const begun = once(process, "SIGUSR2");
  const result = tasks.check(job("loop"));
  await begun;
  last().kill("SIGKILL");
  expect(await result).toEqual(unavailable("exited"));
  expect(await tasks.check(job())).toMatchObject(checked);
  expect(log).toEqual(["start 1", "end 1", "start 2"]);
});

it("a report is held to the subject that the caller keeps", async () => {
  const tasks = preparer();
  const { subject, ...sent } = selection({ tasks: { a: {}, b: {} }, scope: testOf("a") });
  expect(await tasks.check({ ...sent, subject })).toMatchObject({ report: { tasks: [{ taskId: "a" }] } });
  const asked = { ...subject, tasks: subject.tasks.map(task => ({ ...task })) };
  const result = tasks.check({ ...sent, subject: asked });
  // The process has its copy by now, or gets it with what the caller holds.
  await nextTurn();
  Object.assign(asked, { attemptId: "later" });
  expect(await result).toMatchObject({ state: "unavailable", reason: "malformed_answer" });
});
