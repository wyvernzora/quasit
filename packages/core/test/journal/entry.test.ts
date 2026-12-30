import { setTimeout } from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vitest";

import { codes, type EvaluatedRun, type Journal, type QuasitError, ReplayError, type TaskLimits } from "@quasit/core";

import {
  attempt,
  attemptOn,
  beyond,
  ending,
  hostTool,
  issuedAt,
  type JournalRecord,
  memoryJournal,
  only,
  outline,
  type World,
} from "../support/journal.js";
import { family, limited, together, world } from "../support/journal-world.js";
import { type Handler, task } from "../support/test-run.js";

/** What is recorded of each task's time, by its step, in milliseconds since the run began. */
function timesOf(records: readonly JournalRecord[]) {
  const tasks = records.flatMap(({ name, body }) => {
    const { kind, path, subject } = JSON.parse(name) as { kind: string; path: string; subject: { leaf?: true } };
    const { at, deadlineAt = NaN } = JSON.parse(body) as { at: number; deadlineAt?: number };
    const since = kind === "enter" ? [at - issuedAt, deadlineAt - issuedAt] : [at - issuedAt];
    return subject.leaf || kind === "close" ? [] : [[`${kind} ${path}`, since] as const];
  });
  return Object.fromEntries(tasks);
}

/** So many turns of the promises that are waited for. */
async function later(turns: number) {
  for (let turn = 0; turn < turns; turn++) {
    await Promise.resolve();
  }
}

/** The clock of a journal, which goes on only when a test says so. */
function steppingClock(startsAt = 0) {
  let now = issuedAt + startsAt;
  return {
    read: () => now,
    pass(ms: number) {
      now += ms;
    },
  };
}

const limitedTo = (limits: Readonly<Record<string, Partial<TaskLimits>>>, tasks = family) =>
  tasks.map(one => limited(one, limits[one.manifest.name] ?? {}));

it("counts the time of a queued child from its turn, and never past its caller's end", async () => {
  const clock = steppingClock();
  const made = world({ root: together(["a", {}], ["child", {}], ["other", {}]) });
  let openedDuringCall: string[] = [];
  const slow = hostTool("t/a", () => {
    openedDuringCall = [...opened];
    clock.pass(5000);
    return Promise.resolve({});
  });
  const revisions = limitedTo({ root: { timeoutMs: 8000 }, child: { timeoutMs: 1000 }, other: { timeoutMs: 4000 } });
  const memory = memoryJournal([], clock.read);
  const { result, opened } = attemptOn({ ...made, revisions, tools: [slow, ...(made.tools ?? []).slice(1)] }, memory);
  await result;
  expect(openedDuringCall).toEqual(["root"]);
  expect(timesOf(memory.records)).toEqual({
    "open 0": [0],
    "enter 0": [0, 8000],
    "open 0/1": [0],
    "open 0/2": [0],
    "enter 0/1": [5000, 6000],
    "enter 0/2": [5000, 8000],
  });
});

it.each<[string, Pick<EvaluatedRun, "deadlineAt">, number]>([
  ["the run's end, which came first", { deadlineAt: issuedAt + 700 }, 700],
  ["its own limit, which came first", { deadlineAt: issuedAt + 9000 }, 2000],
  ["its own limit where the run has no end", {}, 2000],
])("bounds the root's time by %s", async (_, run, end) => {
  const made = { ...world({}), revisions: limitedTo({ root: { timeoutMs: 2000 } }) };
  const { result, journal } = attempt(made, [], run);
  await result;
  expect(timesOf(journal.records)).toEqual({ "open 0": [0], "enter 0": [0, end] });
});

it("leaves no timer behind when the root's own limits are invalid", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const made = { ...world({}), revisions: limitedTo({ root: { timeoutMs: -1 } }) };
  const { result, settled } = attempt(made);
  expect(await ending(result)).toMatchObject({ code: "invalid" });
  await settled;
  expect(vi.getTimerCount()).toBe(0);
});

it("reads a saved entry back in a later evaluation, and bounds what the task calls by it", async () => {
  const chain = [
    task("root", [{ alias: "mid", target: "mid" }]),
    task("mid", [{ alias: "leaf", target: "leaf" }]),
    task("leaf"),
  ];
  const revisions = limitedTo({ mid: { timeoutMs: 1000 } }, chain);
  const made = { ...world({ root: together(["mid", {}]), mid: together(["leaf", {}]) }), revisions };
  const first = attempt(made);
  await first.result;
  const saved = only(first.journal.records, 0, 1, 2, 3);
  expect(outline(saved).at(-1)).toBe("3 enter 0/0");
  const journal = memoryJournal(saved, steppingClock(60_000).read);
  await attemptOn(made, journal).result;
  expect(timesOf(journal.records)).toMatchObject({
    "enter 0/0": [0, 1000],
    "open 0/0/0": [60_000],
    // Its caller's end has passed. That is recorded, and stops nothing.
    "enter 0/0/0": [60_000, 1000],
  });
});

it("tells each task the time that its call was issued, also if it starts later and is evaluated again", async () => {
  const clock = steppingClock();
  const told: Record<string, number | undefined> = {};
  const telling =
    (name: string, then: Handler = () => Promise.resolve({})): Handler =>
    (invocation, input) => {
      told[name] = invocation.startedAt;
      return then(invocation, input);
    };
  const made = world({ root: telling("root", together(["a", {}], ["child", {}])), child: telling("child") });
  const slow = hostTool("t/a", () => {
    clock.pass(5000);
    return Promise.resolve({});
  });
  const all = { ...made, tools: [slow, ...(made.tools ?? []).slice(1)] };
  const memory = memoryJournal([], clock.read);
  await attemptOn(all, memory).result;
  expect(timesOf(memory.records)).toMatchObject({ "open 0/1": [0], "enter 0/1": [5000, expect.any(Number)] });
  expect(told).toEqual({ root: issuedAt, child: issuedAt });

  told.root = told.child = undefined;
  await attemptOn(all, memoryJournal(memory.records, steppingClock(60_000).read)).result;
  expect(told).toEqual({ root: issuedAt, child: issuedAt });
});

it("records no entry of a task that never starts", async () => {
  const names = ["large", "answered", "strict", "late", "idle"];
  const strict = { type: "object", required: ["x"], properties: { x: { type: "integer" } } };
  const tasks = [
    task(
      "root",
      names.map(name => ({ alias: name, target: name })),
    ),
    ...names.map(name => (name === "strict" ? task(name, [], strict) : task(name))),
  ];
  const revisions = limitedTo({ large: { maxBytes: 5 }, late: { timeoutMs: 0 } }, tasks);
  const root: Handler = async ({ call }) => {
    await call("large", { text: "too long" }).catch(() => undefined);
    await call("answered", {});
    await call("strict", {}).catch(() => undefined);
    await call("late", {}).catch(() => undefined);
    void call("idle", {});
    return {};
  };
  const test = { answers: { answered: [{ output: {} }] } };
  const { result, journal, opened } = attempt({ revisions, handlers: { root } }, [], { test });
  await result;
  expect(opened).toEqual(["root"]);
  const steps = outline(journal.records);
  expect(steps).toEqual([
    ...["0 open 0", "1 enter 0"],
    ...["2 open 0/0", "3 close 0/0 failed"],
    ...["4 open 0/1", "5 result 0/1 succeeded"],
    ...["6 open 0/2", "7 close 0/2 failed"],
    ...["8 open 0/3", "9 close 0/3 failed"],
    ...["10 open 0/4", "11 close 0/4 cancelled", "12 close 0 succeeded"],
  ]);
  const again = attempt({ revisions, handlers: { root } }, journal.records, { test });
  await expect(again.result).resolves.toEqual({});
});

/** A run of a child that makes one call, and what it saved: open and enter 0, the same of 0/0, its call, two closes. */
async function nested(world_: World) {
  const { result, journal } = attempt(world_);
  await result;
  expect(outline(journal.records)[3]).toBe("3 enter 0/0");
  return journal.records;
}
const calling = () => world({ root: together(["child", {}]), child: together(["a", {}]) });

it.each([
  ["a call of the task", "0/0", [0, 1, 2, 4], ["root"]],
  ["the answer to a call of the task", "0/0", [0, 1, 2, 5], ["root"]],
  ["the close of the task", "0/0", [0, 1, 2, 6], ["root"]],
  ["a task that the root called", "0", [0, 2], []],
])("starts no task whose entry is missing where %s is saved", async (_, path, positions, opened) => {
  const again = calling();
  const evaluation = attempt(again, only(await nested(calling()), ...positions));
  const end = await ending(evaluation.result);
  await evaluation.settled;
  expect(end).toBeInstanceOf(ReplayError);
  expect((end as Error).message).toBe(`The journal holds steps of a task without its entry: enter of ${path}`);
  expect(evaluation.opened).toEqual(opened);
  expect(again.ran).toEqual([]);
});

it("enters a task that was only opened before", async () => {
  const records = await nested(calling());
  const { result, opened, journal } = attempt(calling(), only(records, 0, 1, 2));
  await result;
  expect(opened).toEqual(["root", "child"]);
  expect(outline(journal.records)).toEqual(outline(records));
});

/** The records with the end of the task at `path` moved. */
const moving = (records: readonly JournalRecord[], path: string, ms: number) =>
  records.map(record => {
    const { kind, path: own } = JSON.parse(record.name) as { kind: string; path: string };
    const body = JSON.parse(record.body) as { deadlineAt: number };
    const isMoved = kind === "enter" && own === path;
    return isMoved ? { ...record, body: JSON.stringify({ ...body, deadlineAt: body.deadlineAt + ms }) } : record;
  });

it.each([
  ["later than its own limit allows", { timeoutMs: 1000 }, 1],
  ["earlier than its own limit allows", { timeoutMs: 1000 }, -1],
  ["later than its caller's", {}, 1],
  ["earlier than its caller's", {}, -1],
])("refuses a saved entry of a task whose end is %s", async (_, limits, ms) => {
  const made = () => ({ ...calling(), revisions: limitedTo({ child: limits }) });
  const records = await nested(made());
  const { result, settled, opened } = attempt(made(), moving(records, "0/0", ms));
  const end = await ending(result);
  await settled;
  expect(end).toBeInstanceOf(ReplayError);
  expect((end as Error).message).toBe("What a saved entry says of a task's time is not what bounds it: enter of 0/0");
  expect(opened).toEqual(["root"]);
});

it.each([-1, 1])("goes on from a saved entry of the root whose end is %i ms from what it would be now", async ms => {
  const first = attempt(calling(), [], { deadlineAt: issuedAt + 700 });
  await first.result;
  const saved = only(first.journal.records, 0, 1);
  const again = attempt(calling(), saved, { deadlineAt: issuedAt + 700 - ms });
  expect(await ending(again.result)).toEqual({ out: [{ out: [{ a: 1 }] }] });
  // The child is bound by what was saved.
  expect(timesOf(again.journal.records)).toMatchObject({ "enter 0": [0, 700], "enter 0/0": [0, 700] });
});

it("starts no task before everything saved was issued again, nor once its time ran out meanwhile", async () => {
  const other: Handler = async ({ call, drained }) => {
    // Longer than the child has, whose timer was set before.
    await setTimeout(100);
    const reply = call("b", {});
    drained?.();
    return reply;
  };
  const root: Handler = async ({ call }) => {
    const ended = await Promise.allSettled([call("child", {}), call("other", {})]);
    return { ended: ended.map(({ status }) => status) };
  };
  const made = (timeoutMs: number) => ({ ...world({ root, other }), revisions: limitedTo({ child: { timeoutMs } }) });
  const first = attempt(made(10_000));
  await first.result;
  expect(outline(first.journal.records).slice(4, 9)).toEqual([
    "4 enter 0/0",
    "5 close 0/0 succeeded",
    "6 enter 0/1",
    "7 open 0/1/0",
    "8 result 0/1/0 succeeded",
  ]);
  // As if both had run at once: `other` was entered right after the child, whose entry was not saved.
  const moved = only(first.journal.records, 6, 7, 8).map(one => ({ ...one, position: one.position - 1 }));
  const saved = [...only(first.journal.records, 0, 1, 2, 3), ...moved];
  const { result, opened, journal } = attempt(made(20), saved);
  expect(await ending(result)).toEqual({ ended: ["rejected", "fulfilled"] });
  expect(opened).toEqual(["root", "other"]);
  expect(outline(journal.records).slice(4, 5)).toEqual(["4 enter 0/0"]);

  const stopped = attempt(made(20), [...saved, beyond(99)]);
  expect(await ending(stopped.result)).toBeInstanceOf(ReplayError);
  expect(stopped.opened).toEqual(["root", "other"]);
  expect(stopped.journal.records).toEqual([...saved, beyond(99)]);
});

/** A run whose child runs out of time while its input is validated, or else once its driver was opened. */
function runningLate() {
  const timeoutMs = 60_000;
  const now = performance.now.bind(performance);
  let skippedMs = 0;
  let ranOut = "";
  const passing = (when: string) => {
    if (when === ranOut) {
      skippedMs += timeoutMs;
    }
  };
  vi.spyOn(performance, "now").mockImplementation(() => now() + skippedMs);
  vi.spyOn(RegExp.prototype, "test").mockImplementation(function (this: RegExp, text) {
    if (this.source === "^slow$") {
      passing("before");
    }
    return this.exec(text) !== null;
  });
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  const input = { type: "object", properties: { text: { type: "string", pattern: "^slow$" } } };
  const tasks = [task("root", [{ alias: "child", target: "child" }]), task("child", [], input)];
  const revisions = limitedTo({ child: { timeoutMs } }, tasks);
  const root: Handler = ({ call }) =>
    call("child", { text: "slow" }).catch((error: unknown) => ({ code: (error as QuasitError).code }));
  const child: Handler = () => {
    passing("after");
    return Promise.resolve({});
  };
  return async (when: string, saved: readonly JournalRecord[] = []) => {
    ranOut = when;
    const { result, journal, opened } = attempt({ revisions, handlers: { root, child } }, saved);
    expect(await ending(result)).toEqual({ code: codes.timeout });
    expect(opened).toEqual(when === "before" ? ["root"] : ["root", "child"]);
    return journal.records;
  };
}

it.each([
  ["before", "after"],
  ["after", "before"],
])("records the same of a task that runs out of time %s its entry, and %s it when repeated", async (first, then) => {
  const evaluate = runningLate();
  const records = await evaluate(first);
  expect(outline(records)).toEqual([
    ...["0 open 0", "1 enter 0", "2 open 0/0", "3 enter 0/0"],
    ...["4 close 0/0 failed", "5 close 0 succeeded"],
  ]);
  for (const saved of [5, 4]) {
    expect(await evaluate(then, records.slice(0, saved))).toEqual(records);
  }
});

it("opens no driver for a task that was stopped at any moment after its entry was answered", async () => {
  const opens = new Set<number>();
  for (let turns = 0; turns < 50; turns++) {
    const controller = new AbortController();
    const memory = memoryJournal();
    const stopped = Promise.withResolvers<string[]>();
    const record: Journal["record"] = async (position, name, step, write) => {
      const body = await memory.record(position, name, step, write);
      if (step.kind === "enter") {
        void later(turns).then(() => {
          stopped.resolve([...evaluation.opened]);
          controller.abort();
        });
      }
      return body;
    };
    const evaluation = attemptOn(world({}), { ...memory, record }, { signal: controller.signal });
    const opened = await stopped.promise;
    await evaluation.settled;
    expect({ turns, opened: evaluation.opened }).toEqual({ turns, opened });
    opens.add(opened.length);
  }
  // The stop came before the driver was opened, and after it.
  expect(opens).toEqual(new Set([0, 1]));
});

it("makes neither of two calls without a result while a later call differs", async () => {
  const batch = (id: number) => together(["a", {}], ["b", {}], ["c", { id }], ["a", {}]);
  const first = attempt(world({ root: batch(1) }));
  await first.result;
  const records = first.journal.records;
  expect(outline(records).slice(3, 7)).toEqual([
    "3 result 0/0 succeeded",
    "4 open 0/1",
    "5 result 0/1 succeeded",
    "6 open 0/2",
  ]);
  const again = world({ root: batch(2) });
  const saved = only(records, 0, 1, 2, 4, 6, 7).toReversed();
  const { result, settled } = attempt(again, saved);
  const end = await ending(result);
  await settled;
  expect(again.ran).toEqual([]);
  expect((end as Error).message).toBe("The evaluation differs from its journal at position 6: open of 0/2");
});
