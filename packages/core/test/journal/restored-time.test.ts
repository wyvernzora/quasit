import { expect, it } from "vitest";

import { codes, ReplayError } from "@quasit/core";

import { ending, issuedAt, type JournalRecord, only, outline } from "../support/journal.js";
import { entryOf, type RunTime, runTime, toItsEnd } from "../support/run-time.js";
import { type Family, goOn, telling } from "../support/saved-run.js";
import type { Handler } from "../support/test-run.js";

/** What a first attempt saved of a family up to and with this step. */
async function savedUntil(time: RunTime, family: Family, last: string, run = {}) {
  const { result, journal } = goOn(time, family, [], run);
  await ending(result);
  const end = outline(journal.records).findIndex(step => step.replace(/^\d+ /, "").startsWith(last));
  expect(end).toBeGreaterThan(0);
  return only(journal.records, ...Array.from({ length: end + 1 }, (_, position) => position));
}

const bodyAt = (records: readonly JournalRecord[], place: string) => {
  const at = outline(records).findIndex(step => step.includes(` ${place} `));
  return JSON.parse(records.toSorted((one, other) => one.position - other.position)[at]?.body ?? "{}") as object;
};

it("a task that was called before its recorded end calls no other for the first time after that", async () => {
  const time = runTime(600_000);
  const family = {
    limits: { child: { timeoutMs: 1000 } },
    handlers: { root: telling("child", "send"), child: telling("send", "leaf") },
  };
  const saved = await savedUntil(time, family, "result 0/0/0");
  time.block(61_000);
  const again = goOn(time, family, saved);
  await expect(again.result).resolves.toEqual({ ends: [codes.timeout, "send"] });
  expect(again.opened).toEqual(["root", "child"]);
  expect(again.sent).toEqual(["root"]);
  expect(bodyAt(again.journal.records, "close 0/0")).toMatchObject({ error: codes.timeout });
  expect(again.journal.records.slice(0, saved.length)).toEqual(saved);
});

it("a root that was entered calls no task for the first time after its recorded end", async () => {
  const time = runTime(600_000);
  const family = { limits: { root: { timeoutMs: 1000 } }, handlers: { root: telling("send", "other") } };
  const saved = await savedUntil(time, family, "result 0/0");
  time.block(61_000);
  const again = goOn(time, family, saved);
  expect(await ending(again.result)).toMatchObject({ code: codes.timeout });
  expect(again.opened).toEqual(["root"]);
  expect(again.sent).toEqual([]);
  expect(bodyAt(again.journal.records, "close 0")).toMatchObject({ error: codes.timeout });
});

it.each([
  ["a later claim", 5000, 0, 600],
  ["an earlier claim", 400, 0, 400],
  // The journal's times are then ahead of the clock, and no more than its own time is left to the task.
  ["a clock that was set back", 5000, -10_000, 200 + 500],
])("%s gives a task that was entered no new time, and leaves what is saved", async (_, endsAt, setBackMs, end) => {
  const time = runTime(600);
  const run = { deadlineAt: issuedAt + 600 };
  const noted: number[] = [];
  const child: Handler = async (invocation, input) => {
    await invocation.call("send", {});
    return toItsEnd(time, noted)(invocation, input);
  };
  const limits = { child: { timeoutMs: 500 } };
  const first = { limits, handlers: { root: telling("child"), child: telling("send") } };
  time.block(100);
  const saved = await savedUntil(time, first, "result 0/0/0", run);
  expect(entryOf(saved, "0")).toEqual([100, 600]);
  expect(entryOf(saved, "0/0")).toEqual([100, 600]);
  time.block(100);
  const clock = { now: () => time.clock.now() + setBackMs, endsAt: issuedAt + endsAt + setBackMs };
  const again = goOn(time, { limits, handlers: { ...first.handlers, child } }, saved, {
    clock,
    deadlineAt: issuedAt + endsAt,
  });
  await time.pass(1000);
  await ending(again.result);
  // It was read before the task had gone through what was saved.
  expect(noted[1]).toBe(end);
  expect(again.journal.records.slice(0, saved.length)).toEqual(saved);
  expect(again.journal.issued.slice(0, saved.length)).toEqual(saved.map(({ name }) => name));
});

it("a root that is taken up ends at the deadline of the run, before its recorded end and that of the clock", async () => {
  const time = runTime(600_000);
  const noted: number[] = [];
  const family = (root: Handler) => ({ limits: { root: { timeoutMs: 1000 } }, handlers: { root } });
  const saved = await savedUntil(time, family(telling("send")), "result 0/0");
  expect(entryOf(saved, "0")).toEqual([0, 1000]);
  time.block(100);
  const root: Handler = async (invocation, input) => {
    await invocation.call("send", {});
    return toItsEnd(time, noted)(invocation, input);
  };
  const again = goOn(time, family(root), saved, { deadlineAt: issuedAt + 400 });
  await time.pass(1500);
  expect(await ending(again.result)).toMatchObject({ code: codes.timeout });
  expect(noted[1]).toBe(400);
});

it("a task that an attempt enters below a restored one records its caller's recorded end, and has what is left", async () => {
  const time = runTime(1000);
  const noted: number[] = [];
  const family = {
    limits: { child: { timeoutMs: 900 } },
    handlers: { root: telling("child"), child: telling("send", "leaf"), leaf: toItsEnd(time, noted) },
  };
  const saved = await savedUntil(
    time,
    { ...family, handlers: { ...family.handlers, leaf: telling() } },
    "result 0/0/0",
  );
  time.block(300);
  // The run is over before the caller's recorded end.
  const clock = { ...time.clock, endsAt: issuedAt + 700 };
  const again = goOn(time, family, saved, { clock });
  await time.pass(900);
  await ending(again.result);
  expect(entryOf(again.journal.records, "0/0/1")).toEqual([300, 900]);
  expect(noted).toEqual([400, 700]);
});

const three = {
  limits: { child: { timeoutMs: 1000 }, other: { timeoutMs: 1000 } },
  handlers: { child: telling("send"), other: telling("send", "send") },
};

/** Calls one task that ends well, one that does not and a tool, and notes what it has left after each. */
const counting =
  (left: object[]): Handler =>
  async context => {
    const ends: unknown[] = [];
    for (const alias of ["child", "other", "send"]) {
      ends.push(await context.call(alias, {}).catch((error: unknown) => ({ code: (error as { code: string }).code })));
      const { maxBytes, maxToolCalls } = context.limits;
      left.push({ maxBytes, maxToolCalls });
    }
    return { ends } as never;
  };

it("of three calls only that of a task past its end fails, and each costs what it did", async () => {
  const time = runTime(600_000);
  const whole: object[] = [];
  // Its second call is over the end of its time, and so is refused.
  const late: Handler = async invocation => {
    await invocation.call("send", {});
    time.block(2000);
    return invocation.call("send", {});
  };
  const once = goOn(time, { ...three, handlers: { ...three.handlers, root: counting(whole), other: late } });
  const output = await once.result;
  expect(output).toEqual({ ends: [{ ends: ["send"] }, { code: codes.timeout }, {}] });
  const saved = await savedUntil(
    time,
    { ...three, handlers: { ...three.handlers, root: counting([]) } },
    "result 0/1/0",
  );
  time.block(60_000);
  const left: object[] = [];
  const again = goOn(time, { ...three, handlers: { ...three.handlers, root: counting(left) } }, saved);
  await expect(again.result).resolves.toEqual(output);
  expect(again.sent).toEqual(["root"]);
  expect(again.opened).toEqual(["root", "child", "other"]);
  expect(left).toEqual(whole);
});

it("neither a task nor the one beside it sends anything once the one above them is over", async () => {
  const time = runTime(100_000);
  const family = { ...three, handlers: { ...three.handlers, root: telling("child", "other", "send") } };
  const saved = await savedUntil(time, family, "result 0/1/0");
  time.block(100_000);
  const again = goOn(time, family, saved);
  expect(await ending(again.result)).toMatchObject({ code: codes.timeout });
  expect(again.sent).toEqual([]);
  expect(outline(again.journal.records).slice(saved.length)).toEqual(["11 close 0/1 failed", "12 close 0 failed"]);
});

it("an entry alone leaves a task the rest of its time", async () => {
  const time = runTime(5000);
  const noted: number[] = [];
  const family = (child: Handler) => ({
    limits: { child: { timeoutMs: 300 } },
    handlers: { root: telling("child"), child },
  });
  const saved = await savedUntil(time, family(telling()), "enter 0/0");
  time.block(200);
  const again = goOn(time, family(toItsEnd(time, noted)), saved, { waits: { "enter 0/0": 50 } });
  await time.pass(400);
  await expect(again.result).resolves.toEqual({ ends: [codes.timeout] });
  expect(noted).toEqual([50, 300]);
});

it.each([299, 300])(
  "a task whose entry alone is saved has its driver opened only within its time, after %i ms",
  async ms => {
    const time = runTime(5000);
    const family = { limits: { child: { timeoutMs: 300 } }, handlers: { root: telling("child", "send") } };
    const saved = await savedUntil(time, family, "enter 0/0");
    time.block(ms);
    const again = goOn(time, family, saved);
    const isLeft = ms < 300;
    await expect(again.result).resolves.toEqual({ ends: [isLeft ? "child" : codes.timeout, "send"] });
    expect(again.opened).toEqual(isLeft ? ["root", "child"] : ["root"]);
  },
);

it("a task of which only the open was saved is entered anew, as long as its caller has time", async () => {
  const time = runTime(5000);
  const family = { limits: { child: { timeoutMs: 300 } }, handlers: { root: telling("child") } };
  const saved = await savedUntil(time, family, "open 0/0");
  time.block(2000);
  const again = goOn(time, family, saved);
  await expect(again.result).resolves.toEqual({ ends: ["child"] });
  expect(entryOf(again.journal.records, "0/0")).toEqual([2000, 2300]);
});

it("a call that was sent and has no answer is not sent again after the end of its task", async () => {
  const time = runTime(600_000);
  const family = {
    limits: { child: { timeoutMs: 1000 } },
    handlers: { root: telling("child"), child: telling("send") },
  };
  const saved = await savedUntil(time, family, "open 0/0/0");
  time.block(1000);
  const again = goOn(time, family, saved);
  await expect(again.result).resolves.toEqual({ ends: [codes.timeout] });
  expect(again.sent).toEqual([]);
});

it("a task that was stopped at its restored end is refused if the run is evaluated once more", async () => {
  const time = runTime(600_000);
  const family = {
    limits: { child: { timeoutMs: 1000 } },
    handlers: { root: telling("child", "send"), child: telling("send", "send") },
  };
  const saved = await savedUntil(time, family, "result 0/0/0");
  time.block(1000);
  const again = goOn(time, family, saved);
  await again.result;
  const last = goOn(time, family, again.journal.records);
  expect(await ending(last.result)).toBeInstanceOf(ReplayError);
  expect(last.sent).toEqual([]);
});
