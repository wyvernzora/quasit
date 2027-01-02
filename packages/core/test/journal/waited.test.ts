import { expect, it } from "vitest";

import { codes, type PastWait, ReplayError } from "@quasit/core";

import { waitedIn } from "../../src/journal/time.js";
import { ending, only, outline } from "../support/journal.js";
import { entryOf, type RunTime, runTime, toItsEnd } from "../support/run-time.js";
import { type Family, goOn, telling } from "../support/saved-run.js";
import type { Handler } from "../support/test-run.js";

const after = (time: RunTime, ...waits: PastWait[]) => ({ clock: { ...time.clock, waits } });

/** Does the one and then the other, which notes what is left of its time and when that is over. */
const thenToItsEnd =
  (first: Handler, time: RunTime, noted: number[]): Handler =>
  async (invocation, input) => {
    await first(invocation, input);
    return toItsEnd(time, noted)(invocation, input);
  };

it("a wait leaves each task around it the time that it had", async () => {
  const time = runTime(600_000);
  const limits = { root: { timeoutMs: 900 }, child: { timeoutMs: 500 } };
  const first = goOn(time, { limits, handlers: { root: telling("child"), child: telling("send") } });
  await first.result;
  const saved = only(first.journal.records, 0, 1, 2, 3, 4);
  expect(outline(saved).at(-1)).toBe("4 open 0/0/0");
  time.block(100 + 5000);
  const ofChild: number[] = [];
  const ofRoot: number[] = [];
  const handlers = {
    root: thenToItsEnd(telling("child"), time, ofRoot),
    child: thenToItsEnd(telling("send"), time, ofChild),
  };
  const again = goOn(time, { limits, handlers }, saved, after(time, { path: "0/0/0", ms: 5000 }));
  await time.pass(1000);
  expect(await ending(again.result)).toMatchObject({ code: codes.timeout });
  expect(ofChild).toEqual([400, 5500]);
  expect(ofRoot).toEqual([400, 5900]);
});

it("a wait that was opened before a task beside it was entered does not move the end recorded for that", async () => {
  const time = runTime(600_000);
  const limits = { root: { timeoutMs: 900 } };
  const both: Handler = async ({ call }) => ({ ends: await Promise.all([call("child", {}), call("send", {})]) });
  const first = goOn(time, { limits, handlers: { root: both, child: telling("send") } });
  await first.result;
  const saved = only(first.journal.records, 0, 1, 2, 3, 5, 6, 7, 8);
  expect(outline(saved).slice(3, 5)).toEqual(["3 open 0/1", "5 enter 0/0"]);
  expect(entryOf(saved, "0/0")).toEqual([0, 900]);
  time.block(100 + 5000);
  const noted: number[] = [];
  const handlers = { root: thenToItsEnd(both, time, noted), child: telling("send") };
  const again = goOn(time, { limits, handlers }, saved, after(time, { path: "0/1", ms: 5000 }));
  await time.pass(1000);
  expect(await ending(again.result)).toMatchObject({ code: codes.timeout });
  expect(noted).toEqual([800, 5900]);
});

const firstWait = { path: "0/0", ms: 5000 };

/** What is saved of a run that waited once and then entered a child with this limit, up to the open of its one call. */
async function enteredAfterWait(time: RunTime, timeoutMs: number) {
  const family: Family = {
    limits: { root: { timeoutMs: 900 }, child: { timeoutMs } },
    handlers: { root: telling("send", "child"), child: telling("send") },
  };
  const first = goOn(time, family);
  await first.result;
  time.block(100 + firstWait.ms);
  const second = goOn(time, family, only(first.journal.records, 0, 1, 2), after(time, firstWait));
  await expect(second.result).resolves.toEqual({ ends: ["send", "child"] });
  const saved = only(second.journal.records, 0, 1, 2, 3, 4, 5, 6);
  expect(outline(saved).at(-1)).toBe("6 open 0/1/0");
  return { family, saved };
}

it("a task that was entered after a wait is bound by the moved end of its caller, in each later evaluation", async () => {
  const time = runTime(600_000);
  const { family, saved } = await enteredAfterWait(time, 60_000);
  expect(entryOf(saved, "0/1")).toEqual([5100, 5900]);
  time.block(7000);
  const noted: number[] = [];
  const handlers = { ...family.handlers, child: telling("send", "leaf"), leaf: toItsEnd(time, noted) };
  const secondWait = { path: "0/1/0", ms: 7000 };
  const third = goOn(time, { ...family, handlers }, saved, after(time, firstWait, secondWait));
  await time.pass(1000);
  expect(await ending(third.result)).toMatchObject({ code: codes.timeout });
  // The first wait is not inside of the child, whose own recorded end has it already.
  expect(entryOf(third.journal.records, "0/1/1")).toEqual([12_100, 12_900]);
  expect(noted).toEqual([800, 12_900]);

  const untold = goOn(time, family, saved, after(time, secondWait));
  const end = await ending(untold.result);
  expect(end).toBeInstanceOf(ReplayError);
  expect((end as Error).message).toBe("What a saved entry says of a task's time is not what bounds it: enter of 0/1");
});

it("a wait beside a task gives it no time", async () => {
  const time = runTime(600_000);
  const { family, saved } = await enteredAfterWait(time, 300);
  // Its own limit, counted from when it is taken up, would hide an end that is later than that.
  time.block(100);
  const noted: number[] = [];
  const handlers = { ...family.handlers, child: thenToItsEnd(telling("send"), time, noted) };
  const again = goOn(time, { ...family, handlers }, saved, after(time, firstWait));
  await time.pass(1000);
  await expect(again.result).resolves.toEqual({ ends: ["send", codes.timeout] });
  expect(noted).toEqual([200, 5400]);
});

it("counts every wait before a call, and compares places as numbers", () => {
  const waits = [
    { path: "0/0", ms: 1 },
    { path: "0/1", ms: 2 },
    { path: "0/10", ms: 4 },
  ];
  expect(waitedIn(waits, "0", "0/2")).toBe(1 + 2);
});

it("a wait is not inside of a task whose place only begins alike", () => {
  expect(waitedIn([{ path: "0/10/0", ms: 1 }], "0/1")).toBe(0);
});
