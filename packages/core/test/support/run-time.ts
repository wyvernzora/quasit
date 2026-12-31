import { setImmediate } from "node:timers/promises";

import { onTestFinished, vi } from "vitest";

import type { EvaluationClock, Journal } from "@quasit/core";

import { issuedAt, type JournalRecord, memoryJournal } from "./journal.js";
import type { Handler } from "./test-run.js";

/** Resolves once `ms` of the faked time have passed. */
export const sleep = (ms: number) => (ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve());

/**
 * The time of a run that has `allowanceMs` left, on a clock that only the test moves, and with it the timers of core.
 * Restored when the test finishes.
 */
export function runTime(allowanceMs: number) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const madeAt = performance.now();
  let blockedMs = 0;
  const passed = () => performance.now() - madeAt + blockedMs;
  const clock: EvaluationClock = {
    now: () => issuedAt + passed(),
    endsAt: issuedAt + allowanceMs,
  };
  return {
    clock,
    /** Since the run began. */
    passed,
    /** As if the process were busy for so long: no timer is called for it. */
    block(ms: number) {
      blockedMs += ms;
    },
    /** Let so much time pass, one timer after the other, each once all that the one before led to is done. */
    async pass(ms: number) {
      for (let step = 0; step < ms; step += 10) {
        for (let turn = 0; turn < 10; turn++) {
          await setImmediate();
        }
        await vi.advanceTimersByTimeAsync(10);
      }
    },
  };
}

export type RunTime = ReturnType<typeof runTime>;

/** A journal by the run's clock that takes `waits` milliseconds to store the steps it names, as `<kind> <path>`. */
export function slowJournal(time: RunTime, waits: Record<string, number>, saved: readonly JournalRecord[] = []) {
  const memory = memoryJournal(saved, time.clock.now);
  const record: Journal["record"] = async (position, name, step, write) => {
    const body = await memory.record(position, name, step, write);
    await sleep(waits[`${step.kind} ${step.path}`] ?? 0);
    return body;
  };
  return { ...memory, record };
}

/** Runs until it is stopped, and notes what was left of its time as it began and when it was stopped. */
export const toItsEnd =
  (time: RunTime, noted: number[]): Handler =>
  ({ limits, signal }) => {
    noted.push(limits.timeoutMs);
    return new Promise((_, reject) => {
      signal.addEventListener("abort", () => {
        noted.push(time.passed());
        reject(new Error("stopped"));
      });
    });
  };

/** What is recorded of the entry of the task at `path`: its two times, since the run began. */
export function entryOf(records: readonly JournalRecord[], path: string) {
  const entry = records.find(({ name }) => name.includes(`"path":"${path}","kind":"enter"`));
  const { at, deadlineAt } = JSON.parse(entry?.body ?? "{}") as { at: number; deadlineAt: number };
  return [at - issuedAt, deadlineAt - issuedAt];
}

/** Let `work` happen each time an input is checked against the pattern `^slow$`. */
export function onCheck(work: () => void) {
  const test = vi.spyOn(RegExp.prototype, "test").mockImplementation(function (this: RegExp, text) {
    if (this.source === "^slow$") {
      work();
    }
    return this.exec(text) !== null;
  });
  onTestFinished(() => {
    test.mockRestore();
  });
}
