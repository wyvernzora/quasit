import { expect, it } from "vitest";

import { codes, ReplayError } from "@quasit/core";

import { attemptOn, ending, hostTool, issuedAt, type JournalRecord, only, outline } from "../support/journal.js";
import { limited } from "../support/journal-world.js";
import { entryOf, onCheck, runTime, sleep, slowJournal, toItsEnd } from "../support/run-time.js";
import { type Family, goOn, telling } from "../support/saved-run.js";
import { type Handler, task } from "../support/test-run.js";

const longMs = 60_000;

/** The root calls a child that answers with the time it reads, and then sends something. */
const reading = (answer: object = {}): Family => ({
  limits: { child: { timeoutMs: 100 } },
  handlers: {
    root: async ({ call }) => ({ child: await call("child", {}), own: await call("send", {}) }),
    child: async ({ call, startedAt }) => ({ startedAt, ...(await call("send", {})), ...answer }) as never,
  },
});
const childSteps = [0, 1, 2, 3, 4, 5, 6];

it("a task that has ended is gone through again at its own time, however long ago that was over", async () => {
  const time = runTime(10 * longMs);
  time.block(1000);
  const first = goOn(time, reading());
  const output = await first.result;
  expect(output).toEqual({ child: { startedAt: issuedAt + 1000 }, own: {} });
  const saved = only(first.journal.records, ...childSteps);
  expect(outline(saved).at(-1)).toBe("6 close 0/0 succeeded");
  time.block(longMs);
  const again = goOn(time, reading(), saved);
  await expect(again.result).resolves.toEqual(output);
  expect(again.opened).toEqual(["root", "child"]);
  expect(again.sent).toEqual(["root"]);
});

it("a task that ends otherwise than it did is a difference before anything after it starts", async () => {
  const time = runTime(10 * longMs);
  const first = goOn(time, reading());
  await first.result;
  time.block(longMs);
  const again = goOn(time, reading({ other: true }), only(first.journal.records, ...childSteps));
  const end = await ending(again.result);
  expect(end).toBeInstanceOf(ReplayError);
  expect((end as Error).message).toBe("The evaluation differs from its journal at position 6: close of 0/0");
  expect(again.sent).toEqual([]);
});

it("a run whose root has ended answers what it did, also after its own end", async () => {
  const time = runTime(longMs);
  const first = goOn(time, reading());
  const output = await first.result;
  time.block(2 * longMs);
  const again = goOn(time, reading(), first.journal.records);
  await expect(again.result).resolves.toEqual(output);
  expect(again.sent).toEqual([]);
  expect(again.journal.records).toEqual(first.journal.records);
});

it("a task that used up its time without a call does so again", async () => {
  const time = runTime(10 * longMs);
  const family = {
    limits: { child: { timeoutMs: 100 } },
    handlers: { root: telling("child"), child: toItsEnd(time, []) },
  };
  const first = goOn(time, family);
  await time.pass(200);
  await expect(first.result).resolves.toEqual({ ends: [codes.timeout] });
  time.block(longMs);
  const again = goOn(time, family, first.journal.records);
  await time.pass(300);
  await expect(again.result).resolves.toEqual({ ends: [codes.timeout] });
  expect(again.opened).toEqual(["root", "child"]);
});

const childOf = { alias: "child", target: "child" };

const slowInput = { type: "object", properties: { text: { type: "string", pattern: "^slow$" } } };

/** Tests can make its input slow to check. */
const slowChild = task("child", [], slowInput);

it("a task that was entered only once its caller's time was over opens no driver again", async () => {
  const time = runTime(100);
  onCheck(() => {
    time.block(150);
  });
  const root: Handler = ({ call }) => call("child", { text: "slow" });
  const world = { revisions: [task("root", [childOf]), slowChild], handlers: { root } };
  const run = { clock: time.clock, deadlineAt: issuedAt + 100 };
  const first = attemptOn(world, slowJournal(time, {}), run);
  expect(await ending(first.result)).toMatchObject({ code: codes.timeout });
  expect(entryOf(first.journal.records, "0/0")).toEqual([150, 100]);
  expect(first.opened).toEqual(["root"]);
  const saved = only(first.journal.records, 0, 1, 2, 3, 4);
  expect(outline(saved).at(-1)).toBe("4 close 0/0 failed");
  const again = attemptOn(world, slowJournal(time, {}, saved), run);
  expect(await ending(again.result)).toMatchObject({ code: codes.timeout });
  expect(again.opened).toEqual(["root"]);
  expect(outline(again.journal.records)).toEqual([...outline(saved), "5 close 0 failed"]);
});

/** What every reading of the clock takes in the repeated evaluations: more than any task or the run has. */
const readingMs = 5000;

it.each([
  ["all is saved", 100],
  ["the entry of the child is the last that is saved", 4],
])("a saved entry is compared however slowly an evaluation gets to it, where %s", async (_, count) => {
  const time = runTime(1000);
  onCheck(() => undefined);
  const left: number[] = [];
  const root: Handler = async context => {
    const reply = context.call("child", { text: "slow" }).catch(() => ({}));
    left.push(context.limits.maxBytes);
    return reply;
  };
  let isSlow = false;
  const list = () => {
    time.block(isSlow ? readingMs : 0);
    return Promise.resolve([hostTool("far/tool", () => Promise.resolve({}))]);
  };
  const world = {
    revisions: [
      limited(task("root", [childOf, { alias: "far", target: "far/tool" }]), { timeoutMs: 800 }),
      limited(slowChild, { timeoutMs: 100 }),
    ],
    handlers: { root },
    sources: [{ name: "far", list }],
  };
  const first = attemptOn(world, slowJournal(time, {}), { clock: time.clock });
  await first.result;
  expect(outline(first.journal.records)[3]).toBe("3 enter 0/0");
  const saved = first.journal.records.slice(0, count);
  isSlow = true;
  const slowly = () => {
    time.block(readingMs);
    return time.clock.now();
  };
  const again = attemptOn(world, slowJournal(time, {}, saved), { clock: { ...time.clock, now: slowly } });
  await time.pass(50);
  const end = await ending(again.result);
  if (count === 4) {
    // Then nothing is left of the root's time.
    expect(end).toMatchObject({ code: codes.timeout });
  } else {
    expect(end).toEqual(await first.result);
  }
  expect(again.journal.issued.slice(0, saved.length)).toEqual(saved.map(({ name }) => name));
  expect(again.journal.records.slice(0, saved.length)).toEqual(saved);
  expect(left[1]).toBe(left[0]);
});

it("reading what is saved slowly ends no task that has ended, nor one above it", async () => {
  const time = runTime(10 * longMs);
  const first = goOn(time, reading());
  const output = await first.result;
  // Each is less than the child has, and all of them more.
  const waits = Object.fromEntries(["open 0/0/0", "result 0/0/0", "enter 0/0", "open 0/0"].map(step => [step, 80]));
  const again = goOn(time, reading(), first.journal.records, { waits });
  await time.pass(500);
  await expect(again.result).resolves.toEqual(output);
});

it("a slow evaluation compares a task that has ended also once the time of the one above it is over", async () => {
  const time = runTime(1000);
  const first = goOn(time, reading());
  await first.result;
  const saved = only(first.journal.records, ...childSteps);
  time.block(900);
  const again = goOn(time, reading(), saved, { waits: { "open 0/0": 200 } });
  await time.pass(300);
  expect(await ending(again.result)).toMatchObject({ code: codes.timeout });
  expect(again.opened).toEqual(["root", "child"]);
  expect(again.sent).toEqual([]);
  expect(outline(again.journal.records)).toEqual([...outline(saved), "7 close 0 failed"]);
});

it("a task that failed before its entry is refused where a faster evaluation gets to that", async () => {
  const time = runTime(10 * longMs);
  const family = {
    limits: { child: { timeoutMs: 100 } },
    handlers: { root: telling("child"), child: telling("leaf") },
  };
  const first = goOn(time, family, [], { waits: { "open 0/0/0": 200 } });
  await time.pass(300);
  await expect(first.result).resolves.toEqual({ ends: [codes.timeout] });
  expect(outline(first.journal.records)[5]).toBe("5 close 0/0/0 failed");
  const again = goOn(time, family, first.journal.records);
  const end = await ending(again.result);
  expect((end as Error).message).toBe("The evaluation differs from its journal at position 5: enter of 0/0/0");
  expect(again.opened).toEqual(["root", "child"]);
});

it("a root that ran out of time as its tools were bound does so again", async () => {
  const time = runTime(10 * longMs);
  const list = () => sleep(150).then(() => []);
  const world = {
    revisions: [limited(task("root", [{ alias: "far", target: "far/tool" }]), { timeoutMs: 100 })],
    handlers: {},
    sources: [{ name: "far", list }],
  };
  const first = attemptOn(world, slowJournal(time, {}), { clock: time.clock });
  await time.pass(200);
  expect(await ending(first.result)).toMatchObject({ code: codes.timeout });
  expect(outline(first.journal.records)).toEqual(["0 open 0", "1 close 0 failed"]);
  time.block(longMs);
  const again = attemptOn(world, slowJournal(time, {}, first.journal.records), { clock: time.clock });
  await time.pass(200);
  expect(await ending(again.result)).toMatchObject({ code: codes.timeout });
});

it("a call that its target refused fails the same after the end of its caller", async () => {
  const time = runTime(10 * longMs);
  const strict = { type: "object", required: ["text"], properties: { text: { type: "string" } } };
  const world = {
    revisions: [limited(task("root", [childOf]), { timeoutMs: 100 }), task("child", [], strict)],
    handlers: { root: telling("child", "child") },
  };
  const first = attemptOn(world, slowJournal(time, {}), { clock: time.clock });
  await expect(first.result).resolves.toEqual({ ends: [codes.invalid, codes.invalid] });
  time.block(longMs);
  const again = attemptOn(world, slowJournal(time, {}, first.journal.records), { clock: time.clock });
  await expect(again.result).resolves.toEqual({ ends: [codes.invalid, codes.invalid] });
});

const changed = (records: readonly JournalRecord[], position: number, ms: number) =>
  records.map(record => {
    const body = JSON.parse(record.body) as { deadlineAt: number };
    return record.position === position
      ? { ...record, body: JSON.stringify({ ...body, deadlineAt: body.deadlineAt + ms }) }
      : record;
  });

it.each<[string, (records: readonly JournalRecord[]) => JournalRecord[], string]>([
  [
    "was deleted below its close",
    records => records.filter(({ position }) => position !== 3),
    "The journal holds steps of a task without its entry: enter of 0/0",
  ],
  [
    "says a later end",
    records => changed(records, 3, 1),
    "What a saved entry says of a task's time is not what bounds it: enter of 0/0",
  ],
  [
    "is over after the recorded end of its caller",
    // Of the 30 minutes that the root has by default, 50 ms are left.
    records => changed(records, 1, 50 - 1_800_000),
    "What a saved entry says of a task's time is not what bounds it: enter of 0/0",
  ],
])("a task that has ended is refused where its entry %s", async (_, change, message) => {
  const time = runTime(10 * longMs);
  const first = goOn(time, reading());
  await first.result;
  time.block(longMs);
  const again = goOn(time, reading(), change(only(first.journal.records, ...childSteps)));
  const end = await ending(again.result);
  expect(end).toBeInstanceOf(ReplayError);
  expect((end as Error).message).toBe(message);
  expect(again.opened).toEqual(["root"]);
  expect(again.sent).toEqual([]);
});
