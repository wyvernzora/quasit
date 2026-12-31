import { expect, it, vi } from "vitest";

import { codes, type QuasitError, type TaskLimits } from "@quasit/core";

import { attemptOn, ending, hostTool, issuedAt, only, outline } from "../support/journal.js";
import { limited } from "../support/journal-world.js";
import { entryOf, onCheck, runTime, sleep, slowJournal, toItsEnd } from "../support/run-time.js";
import { type Handler, task } from "../support/test-run.js";

const childOf = { alias: "child", target: "child" };
const own = { alias: "tool", target: "t/tool" };

/** `root` may call the tool `t/tool` and `child`, whose input is one of a pattern that tests can make slow to check. */
function tasks(limits: Readonly<Record<string, Partial<TaskLimits>>> = {}) {
  const input = { type: "object", properties: { text: { type: "string", pattern: "^slow$" } } };
  const all = [task("root", [own, childOf]), task("child", [{ alias: "leaf", target: "leaf" }], input), task("leaf")];
  return all.map(one => limited(one, limits[one.manifest.name] ?? {}));
}

const tools = [hostTool("t/tool", () => Promise.resolve({}))];

/** Calls the child and answers what it failed with. */
const catching: Handler = ({ call }) =>
  call("child", { text: "slow" }).catch((error: unknown) => ({ failed: (error as QuasitError).code }));

it("a called task has one time, from its entry on, to store that, to open and to run", async () => {
  const time = runTime(900);
  const noted: number[] = [];
  const root: Handler = async (invocation, input) => {
    const [, ended] = await Promise.all([invocation.call("tool", {}), catching(invocation, input)]);
    return ended;
  };
  const world = {
    revisions: tasks({ child: { timeoutMs: 300 } }),
    handlers: { root, child: toItsEnd(time, noted) },
    // The child waits for this call before it has its turn.
    tools: [hostTool("t/tool", () => sleep(350).then(() => ({})))],
    opening: (name: string) => sleep(name === "child" ? 100 : 0),
  };
  const journal = slowJournal(time, { "enter 0/1": 100 });
  const { result } = attemptOn(world, journal, { clock: time.clock });
  await time.pass(850);
  await expect(result).resolves.toEqual({ failed: codes.timeout });
  expect(entryOf(journal.records, "0/1")).toEqual([350, 650]);
  expect(noted).toEqual([100, 650]);
});

it.each([
  ["the run's", 600, {}, 600],
  ["its own limit, which is less", 600, { timeoutMs: 500 }, 500],
])("the root has one time, %s, for all that it waits for", async (_, allowanceMs, limits, end) => {
  const time = runTime(allowanceMs);
  const noted: number[] = [];
  const world = {
    revisions: [limited(task("root", [{ alias: "far", target: "far/tool" }]), limits)],
    handlers: { root: toItsEnd(time, noted) },
    sources: [{ name: "far", list: () => sleep(100).then(() => [hostTool("far/tool", () => Promise.resolve({}))]) }],
    opening: () => sleep(100),
  };
  const { result } = attemptOn(world, slowJournal(time, { "enter 0": 100 }), { clock: time.clock });
  const ended = expect(result).rejects.toMatchObject({ code: codes.timeout });
  await time.pass(800);
  await ended;
  expect(noted).toEqual([end - 300, end]);
});

it("the root loses nothing to what passes right after its account was made", async () => {
  const time = runTime(1000);
  let readings = 0;
  const now = () => {
    const at = time.clock.now();
    // The first is of when the account was made.
    if (++readings === 1) {
      time.block(200);
    }
    return at;
  };
  const clock = { ...time.clock, now };
  const world = { revisions: [task("root")], handlers: { root: () => sleep(750).then(() => ({ done: true })) } };
  const first = attemptOn(world, slowJournal(time, {}), { clock });
  await time.pass(1000);
  expect(await ending(first.result)).toEqual({ done: true });
  const { records } = first.journal;
  const again = attemptOn(world, slowJournal(time, {}, records), { clock });
  await time.pass(1000);
  expect(await ending(again.result)).toEqual({ done: true });
  expect(again.journal.records).toEqual(records);
});

it.each([
  ["a first attempt", 0],
  ["a later one, which finds only that it was called", 1],
])("the root ends when the time of the run does and not at the end it records, at %s", async (_, saved) => {
  const time = runTime(800);
  const world = { revisions: [limited(task("root"), { timeoutMs: 900 })], handlers: {} };
  const { records } = attemptOn(world, slowJournal(time, {}), { clock: time.clock }).journal;
  await time.pass(10);
  const noted: number[] = [];
  const stopping = { ...world, handlers: { root: toItsEnd(time, noted) } };
  const journal = slowJournal(time, {}, records.slice(0, saved));
  // As when the system clock was set back by 200 ms between the claim of the run and the attempt.
  const { result } = attemptOn(stopping, journal, { clock: time.clock, deadlineAt: issuedAt + 1000 });
  const ended = expect(result).rejects.toMatchObject({ code: codes.timeout });
  await time.pass(1000);
  await ended;
  expect(noted[1]).toBe(800);
  expect(entryOf(journal.records, "0")[1]).toBeGreaterThan(800);
});

it("a run whose deadline comes before the end of its clock is over at that", async () => {
  const time = runTime(5000);
  const run = { clock: time.clock, deadlineAt: issuedAt + 100 };
  const noted: number[] = [];
  const waiting = attemptOn(
    { revisions: tasks(), tools, handlers: { root: toItsEnd(time, noted) } },
    slowJournal(time, {}),
    run,
  );
  await time.pass(200);
  expect(noted).toEqual([100, 100]);
  expect(await ending(waiting.result)).toMatchObject({ code: codes.timeout });
});

it("a task is not entered after the deadline of the run, though its clock ends later", async () => {
  const time = runTime(5000);
  const root: Handler = (invocation, input) => {
    time.block(150);
    return catching(invocation, input);
  };
  const run = { clock: time.clock, deadlineAt: issuedAt + 100 };
  const { result, opened, journal } = attemptOn(
    { revisions: tasks(), tools, handlers: { root } },
    slowJournal(time, {}),
    run,
  );
  expect(await ending(result)).toMatchObject({ code: codes.timeout });
  expect(opened).toEqual(["root"]);
  expect(outline(journal.records).filter(step => step.includes("enter"))).toEqual(["1 enter 0"]);
});

it("a run that ended well before its deadline, though its clock ends later, is evaluated again without a difference", async () => {
  const time = runTime(5000);
  const run = { clock: time.clock, deadlineAt: issuedAt + 100 };
  const root: Handler = (invocation, input) => {
    time.block(90);
    return catching(invocation, input);
  };
  const world = { revisions: tasks(), tools, handlers: { root } };
  const first = attemptOn(world, slowJournal(time, {}), run);
  await expect(first.result).resolves.toEqual({ ran: "child" });
  expect(entryOf(first.journal.records, "0/0")).toEqual([90, 100]);
  const again = attemptOn(world, slowJournal(time, {}, first.journal.records), run);
  await expect(again.result).resolves.toEqual({ ran: "child" });
  expect(again.journal.records).toEqual(first.journal.records);
});

it.each([
  ["its tools are bound", "bind", [], ["0 open 0", "1 close 0 failed"]],
  ["its driver is opened", "open", ["root"], ["0 open 0", "1 enter 0", "2 close 0 failed"]],
])("the root does not go on once its time ends as %s, though no timer could tell", async (_, when, opened, steps) => {
  const time = runTime(500);
  const ran = vi.fn(() => Promise.resolve({}));
  const passing = (now: string) => {
    if (now === when) {
      time.block(500);
    }
  };
  const list = () => {
    passing("bind");
    return Promise.resolve([hostTool("far/tool", () => Promise.resolve({}))]);
  };
  const world = {
    revisions: [task("root", [{ alias: "far", target: "far/tool" }])],
    handlers: { root: ran },
    sources: [{ name: "far", list }],
    opening: () => {
      passing("open");
      return Promise.resolve();
    },
  };
  const evaluation = attemptOn(world, slowJournal(time, {}), { clock: time.clock });
  await expect(evaluation.result).rejects.toMatchObject({ code: codes.timeout });
  expect(evaluation.opened).toEqual(opened);
  expect(ran).not.toHaveBeenCalled();
  expect(outline(evaluation.journal.records)).toEqual(steps);
});

it("a task whose time ends while its entry is stored opens no driver, and its caller goes on", async () => {
  const time = runTime(900);
  const world = { revisions: tasks({ child: { timeoutMs: 100 } }), handlers: { root: catching }, tools };
  const journal = slowJournal(time, { "enter 0/0": 200 });
  const { result, opened } = attemptOn(world, journal, { clock: time.clock });
  await time.pass(300);
  await expect(result).resolves.toEqual({ failed: codes.timeout });
  expect(opened).toEqual(["root"]);
  expect(outline(journal.records)).toEqual([
    ...["0 open 0", "1 enter 0", "2 open 0/0", "3 enter 0/0"],
    ...["4 close 0/0 failed", "5 close 0 succeeded"],
  ]);
  expect(JSON.parse(journal.records[4]?.body ?? "")).toMatchObject({ error: codes.timeout });
});

it("a called task's time has not begun while its input is checked, however long that takes", async () => {
  const time = runTime(900);
  onCheck(() => {
    time.block(200);
  });
  const noted: number[] = [];
  const world = {
    revisions: tasks({ child: { timeoutMs: 100 } }),
    handlers: { root: catching, child: toItsEnd(time, noted) },
    tools,
  };
  const journal = slowJournal(time, {});
  const { result, opened } = attemptOn(world, journal, { clock: time.clock });
  await time.pass(200);
  await expect(result).resolves.toEqual({ failed: codes.timeout });
  expect(opened).toEqual(["root", "child"]);
  expect(entryOf(journal.records, "0/0")).toEqual([200, 300]);
  expect(noted).toEqual([100, 300]);
});

/** What a caller does that is stopped while the open of its call is stored. */
const stoppingItself: Record<string, Handler> = {
  "runs out of time": ({ call }) => call("leaf", {}),
  "goes over maxBytes": async invocation => {
    const reply = invocation.call("leaf", {});
    await sleep(100);
    invocation.emit({ type: "progress", text: "x".repeat(100) });
    return reply;
  },
};

it.each([
  ["runs out of time", { timeoutMs: 100 }, codes.timeout],
  ["goes over maxBytes", { maxBytes: 100 }, codes.limit],
])("a task whose caller %s before its entry has none, and opens no driver", async (what, limits, code) => {
  const time = runTime(900);
  const child = stoppingItself[what] ?? catching;
  const world = { revisions: tasks({ child: limits }), handlers: { root: catching, child }, tools };
  const journal = slowJournal(time, { "open 0/0/0": 200 });
  const { result, opened } = attemptOn(world, journal, { clock: time.clock });
  await time.pass(300);
  await expect(result).resolves.toEqual({ failed: code });
  expect(opened).toEqual(["root", "child"]);
  expect(outline(journal.records).slice(4)).toEqual([
    ...["4 open 0/0/0", "5 close 0/0/0 failed"],
    ...["6 close 0/0 failed", "7 close 0 succeeded"],
  ]);
});

it("without a clock a task that an earlier attempt entered has its whole time again", async () => {
  const time = runTime(900);
  const noted: number[] = [];
  const world = {
    revisions: tasks({ child: { timeoutMs: 300 }, root: { timeoutMs: 800 } }),
    handlers: { root: (...given: Parameters<Handler>) => (noted.push(given[0].limits.timeoutMs), catching(...given)) },
    tools,
    opening: () => sleep(100),
  };
  const first = attemptOn(world, slowJournal(time, {}), { clock: time.clock });
  await time.pass(300);
  await first.result;
  const saved = only(first.journal.records, 0, 1, 2, 3);
  expect(outline(saved).at(-1)).toBe("3 enter 0/0");
  noted.length = 0;
  const handlers = { ...world.handlers, child: toItsEnd(time, noted) };
  const again = attemptOn({ ...world, handlers }, slowJournal(time, { "enter 0/0": 100 }, saved));
  const startedAt = time.passed();
  await time.pass(700);
  await expect(again.result).resolves.toEqual({ failed: codes.timeout });
  // Both were opened for 100 ms, and each has its limit from then.
  expect(noted).toEqual([800, 300, startedAt + 100 + 100 + 100 + 300]);
});

it("without a clock a called task has its time again once its driver is opened", async () => {
  const time = runTime(900);
  const handlers = { root: catching, child: () => sleep(60).then(() => ({ done: true })) };
  const opening = (name: string) => sleep(name === "child" ? 60 : 0);
  const world = { revisions: tasks({ child: { timeoutMs: 100 } }), handlers, tools, opening };
  const { result } = attemptOn(world, slowJournal(time, {}));
  await time.pass(200);
  await expect(result).resolves.toEqual({ done: true });
});

it("a root whose tools are refused only after its time ends as that", async () => {
  const time = runTime(100);
  const policy = () => {
    time.block(150);
    return false;
  };
  const world = { revisions: [task("root", [own])], handlers: {}, tools, policy };
  const { response, result, settled } = attemptOn(world, slowJournal(time, {}), { clock: time.clock });
  const timeout = expect.objectContaining({ code: codes.timeout }) as unknown;
  expect(await ending(result)).toEqual(timeout);
  expect(await ending(response)).toEqual(timeout);
  await settled;
});
