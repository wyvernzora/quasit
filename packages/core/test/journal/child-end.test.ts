import { expect, it } from "vitest";

import { codes, type JsonObject, type QuasitError, type TaskLimits } from "@quasit/core";

import { goOn, holding, latch, settledOf } from "../support/held.js";
import { attemptOn, ending, hostTool, type JournalRecord, memoryJournal, only, outline } from "../support/journal.js";
import { leaves, limited, world } from "../support/journal-world.js";
import { runTime } from "../support/run-time.js";
import { type Handler, task } from "../support/test-run.js";

const timeoutMs = 100;
const broken = new Error("the journal is broken");
const heard = "Task failed: child";

const childOf = { alias: "child", target: "child" };
const otherOf = { alias: "other", target: "other" };

/** `root` may call `child`, `other` and the tools, and `child` may call `other` and the tools. Only `child` has little time. */
const tasks = () => [
  task("root", [...leaves, childOf, otherOf]),
  limited(task("child", [...leaves, otherOf]), { timeoutMs }),
  limited(task("other", leaves), { maxBytes: 1000 }),
];

const clocked = (allowanceMs = 60_000) => {
  const time = runTime(allowanceMs);
  return { time, run: { clock: time.clock } };
};

/** Ends as soon as it is stopped. */
const untilStopped: Handler = ({ signal }) =>
  new Promise((_, reject) => {
    signal.addEventListener("abort", () => {
      reject(new Error("stopped"));
    });
  });

/** The root calls the child, tells what it hears of it, and goes on with `after`. */
function hearing(after: Handler) {
  const heard: { code: string; message: string }[] = [];
  const root: Handler = async (invocation, input) => {
    await invocation.call("child", {}).catch((error: unknown) => {
      const { code, message } = error as QuasitError;
      heard.push({ code, message });
    });
    return after(invocation, input);
  };
  return { root, heard };
}

const once = [{ code: codes.timeout, message: heard }];

/** The tools `a`, which does this, and `b` and `c` of the world. */
const withTool = (made: ReturnType<typeof world>, execute: () => Promise<JsonObject>) => [
  hostTool("t/a", execute),
  ...(made.tools ?? []).slice(1),
];

const disposingChild = (pass: () => Promise<unknown>) => (name: string) =>
  name === "child" ? pass() : Promise.resolve();

it.each([
  ["is disposed", false],
  ["ignores its signal", true],
])(
  "a parent hears the end of its child's time while that %s, and does nothing new before it ended",
  async (_, ignores) => {
    const { time, run } = clocked();
    const driver = latch<JsonObject>();
    const { root, heard } = hearing(async ({ call }) => ({ b: await call("b", {}), other: await call("other", {}) }));
    const made = world({ root, child: ignores ? driver.pass : untilStopped });
    const disposing = disposingChild(ignores ? () => Promise.resolve() : driver.pass);
    const evaluation = attemptOn({ ...made, revisions: tasks(), disposing }, memoryJournal(), run);
    await time.pass(2 * timeoutMs);
    await driver.reached;
    await goOn();
    expect(heard).toEqual(once);
    expect(made.ran).toEqual([]);
    expect(evaluation.opened).toEqual(["root", "child"]);
    const before = ["0 open 0", "1 enter 0", "2 open 0/0", "3 enter 0/0", "4 close 0/0 failed", "5 open 0/1"];
    expect(outline(evaluation.journal.records)).toEqual(before);
    driver.resolve({ late: true });
    expect(await ending(evaluation.result)).toEqual({ b: { b: 1 }, other: { ran: "other" } });
    await evaluation.settled;
    expect(heard).toEqual(once);
    expect(evaluation.disposed).toEqual(["child", "other", "root"]);
    expect(outline(evaluation.journal.records)).toEqual([
      ...before,
      ...["6 result 0/1 succeeded", "7 open 0/2", "8 enter 0/2", "9 close 0/2 succeeded", "10 close 0 succeeded"],
    ]);
  },
);

it.each([
  ["returns", () => Promise.resolve({ caught: true })],
  ["calls again", ({ call }) => call("b", {})],
] satisfies [string, Handler][])(
  "a journal that fails to close the child ends the run after its parent caught the timeout and %s",
  async (_, after) => {
    const { time, run } = clocked();
    const tool = latch<JsonObject>();
    const { journal, held } = holding("close 0/0");
    const { root, heard } = hearing(after);
    const made = world({ root, child: ({ call }) => call("a", {}) });
    const { result, response, settled } = attemptOn(
      { ...made, revisions: tasks(), tools: withTool(made, tool.pass) },
      journal,
      run,
    );
    await tool.reached;
    await time.pass(2 * timeoutMs);
    expect(heard).toEqual(once);
    await held.reached;
    const before = ["0 open 0", "1 enter 0", "2 open 0/0", "3 enter 0/0", "4 open 0/0/0"];
    expect(outline(journal.records)).toEqual(before);
    held.reject(broken);
    expect(await ending(result)).toBe(broken);
    expect(await ending(response)).toBe(broken);
    tool.resolve({});
    await settled;
    expect(outline(journal.records)).toEqual(before);
    expect(made.ran).toEqual([]);
  },
);

it("the end of a parent waits for the close of its child and what that is missing, but not for the driver", async () => {
  const { time, run } = clocked();
  const tool = latch<JsonObject>();
  const driver = latch();
  const { root, heard } = hearing(() => Promise.resolve({ caught: true }));
  const made = world({ root, child: ({ call }) => call("a", {}) });
  const { journal, disposed, ...evaluation } = attemptOn(
    { ...made, revisions: tasks(), tools: withTool(made, tool.pass), disposing: disposingChild(driver.pass) },
    memoryJournal(),
    run,
  );
  await tool.reached;
  await time.pass(2 * timeoutMs);
  expect(heard).toEqual(once);
  expect(await settledOf(evaluation)).toEqual([]);
  expect(journal.records).toHaveLength(5);
  tool.resolve({ late: true });
  expect(await ending(evaluation.result)).toEqual({ caught: true });
  await driver.reached;
  expect(await settledOf(evaluation)).toEqual(["response", "result"]);
  expect(outline(journal.records)).toEqual([
    ...["0 open 0", "1 enter 0", "2 open 0/0", "3 enter 0/0", "4 open 0/0/0"],
    ...["5 result 0/0/0 failed", "6 close 0/0 failed", "7 close 0 succeeded"],
  ]);
  driver.resolve(undefined);
  await evaluation.settled;
  expect(disposed.toSorted()).toEqual(["child", "root"]);
});

/** Makes these calls at once, takes no notice of what they end with, and ends only with the promise. */
const ignoring =
  (end: () => Promise<JsonObject>, ...calls: [string, JsonObject][]): Handler =>
  ({ call }) => {
    for (const [alias, input] of calls) {
      void call(alias, input);
    }
    return end();
  };

it("closes all that a stopped child had called before its parent can call again", async () => {
  const { time, run } = clocked();
  const drivers = { child: latch<JsonObject>(), other: latch<JsonObject>() };
  const { root } = hearing(({ call }) => call("b", {}));
  const made = world({
    root,
    // The last sends more than its target takes.
    child: ignoring(drivers.child.pass, ["other", {}], ["a", {}], ["other", {}], ["other", { text: "x".repeat(2000) }]),
    other: ignoring(drivers.other.pass, ["c", {}], ["a", {}]),
  });
  const tool = latch<JsonObject>();
  const tools = [...(made.tools ?? []).slice(0, 2), hostTool("t/c", tool.pass)];
  const { journal, ...evaluation } = attemptOn({ ...made, revisions: tasks(), tools }, memoryJournal(), run);
  await tool.reached;
  await time.pass(2 * timeoutMs);
  tool.resolve({});
  await goOn();
  expect(evaluation.opened).toEqual(["root", "child", "other"]);
  expect(made.ran).toEqual([]);
  const steps = [
    ...["0 open 0", "1 enter 0", "2 open 0/0", "3 enter 0/0"],
    ...["4 open 0/0/0", "5 open 0/0/1", "6 result 0/0/1 cancelled", "7 open 0/0/2", "8 open 0/0/3"],
    ...["9 enter 0/0/0", "10 open 0/0/0/0", "11 result 0/0/0/0 failed"],
    ...["12 open 0/0/0/1", "13 result 0/0/0/1 cancelled"],
    ...["14 close 0/0/0 failed", "15 close 0/0/2 cancelled", "16 close 0/0/3 failed", "17 close 0/0 failed"],
    "18 open 0/1",
  ];
  expect(outline(journal.records)).toEqual(steps);
  drivers.child.resolve({});
  await goOn();
  // The one below it still runs.
  expect(made.ran).toEqual([]);
  drivers.other.resolve({});
  expect(await ending(evaluation.result)).toEqual({ b: 1 });
  await evaluation.settled;
  expect(outline(journal.records)).toEqual([...steps, "19 result 0/1 succeeded", "20 close 0 succeeded"]);
  expect(evaluation.disposed.toSorted()).toEqual(["child", "other", "root"]);
});

it("counts what a stopped child still reports once, and nothing of what it answers", async () => {
  const { time, run } = clocked();
  const driver = latch<JsonObject>();
  const left: Partial<TaskLimits>[] = [];
  const { root } = hearing(async invocation => {
    left.push(invocation.limits);
    const reply = await invocation.call("b", {});
    left.push(invocation.limits);
    return reply;
  });
  const child: Handler = async invocation => {
    const answer = await driver.pass();
    invocation.emit({ type: "usage", usage: { totalTokens: 7, complete: false } });
    return answer;
  };
  const evaluation = attemptOn({ ...world({ root, child }), revisions: tasks() }, memoryJournal(), run);
  await time.pass(2 * timeoutMs);
  driver.resolve({ late: "x".repeat(500) });
  expect(await ending(evaluation.result)).toEqual({ b: 1 });
  await evaluation.settled;
  const [before, after] = left;
  expect((before?.maxTokens ?? 0) - (after?.maxTokens ?? 0)).toBe(7);
  // The input of the call and its answer.
  expect((before?.maxBytes ?? 0) - (after?.maxBytes ?? 0)).toBe('{}{"b":1}'.length);
});

it("a host that closes while a stopped child is disposed gets no outcome, and waits for the disposal alone", async () => {
  const { time, run } = clocked();
  const driver = latch();
  const closing = new AbortController();
  const { root, heard } = hearing(({ call }) => call("b", {}));
  const made = world({ root, child: untilStopped });
  const { journal, ...evaluation } = attemptOn(
    { ...made, revisions: tasks(), disposing: disposingChild(driver.pass) },
    memoryJournal(),
    { ...run, signal: closing.signal },
  );
  await time.pass(2 * timeoutMs);
  expect(heard).toEqual(once);
  closing.abort();
  expect(await ending(evaluation.result)).toMatchObject({ code: codes.cancelled });
  expect(await settledOf(evaluation)).toEqual(["response", "result"]);
  driver.resolve(undefined);
  await evaluation.settled;
  expect(made.ran).toEqual([]);
  expect(outline(journal.records)).toEqual([
    ...["0 open 0", "1 enter 0", "2 open 0/0", "3 enter 0/0", "4 close 0/0 failed", "5 open 0/1"],
  ]);
});

it("nothing new begins above a task that was left, though the one that called it has returned", async () => {
  const { time, run } = clocked();
  const driver = latch<JsonObject>();
  const { root: child, heard } = hearing(() => Promise.resolve({ caught: true }));
  const root: Handler = async ({ call }) => ({ middle: await call("middle", {}), b: await call("b", {}) });
  const revisions = [task("root", [...leaves, { alias: "middle", target: "middle" }]), task("middle", [childOf])];
  const made = world({ root, middle: child, child: driver.pass });
  const { journal, ...evaluation } = attemptOn(
    { ...made, revisions: [...revisions, limited(task("child"), { timeoutMs })] },
    memoryJournal(),
    run,
  );
  await time.pass(2 * timeoutMs);
  await goOn();
  expect(heard).toEqual(once);
  expect(outline(journal.records).slice(-3)).toEqual(["6 close 0/0/0 failed", "7 close 0/0 succeeded", "8 open 0/1"]);
  expect(made.ran).toEqual([]);
  driver.resolve({});
  expect(await ending(evaluation.result)).toEqual({ middle: { caught: true }, b: { b: 1 } });
  await evaluation.settled;
});

it("a parent whose own time ends with its child's hears of its own end alone", async () => {
  const { time, run } = clocked(timeoutMs);
  const { root, heard } = hearing(({ call }) => call("b", {}));
  const made = world({ root, child: untilStopped });
  const driver = latch();
  const { journal, ...evaluation } = attemptOn(
    { ...made, revisions: tasks(), disposing: disposingChild(driver.pass) },
    memoryJournal(),
    run,
  );
  await time.pass(2 * timeoutMs);
  await driver.reached;
  // Nobody goes on whom the child could hold up, so the root waits for it.
  expect(await settledOf(evaluation)).toEqual(["response"]);
  driver.resolve(undefined);
  expect(await ending(evaluation.result)).toMatchObject({ code: codes.timeout });
  await evaluation.settled;
  expect(heard).toEqual([{ code: codes.timeout, message: "Invocation timed out" }]);
  expect(outline(journal.records).slice(-2)).toEqual(["4 close 0/0 failed", "5 close 0 failed"]);
});

/** The kind and the path of each step in the order in which they were stored. */
const stored = (records: readonly JournalRecord[]) =>
  records.map(({ name }) => {
    const { kind, path } = JSON.parse(name) as { kind: string; path: string };
    return `${kind} ${path}`;
  });

/** Calls the child and this beside it, and returns once either fails. */
const beside =
  (alias: string): Handler =>
  ({ call }) =>
    Promise.all([call("child", {}), call(alias, {})]).then(
      () => ({}),
      () => ({ caught: true }),
    );

it.each([
  ["a tool", "b", "result 0/1"],
  ["a task", "other", "close 0/1"],
])(
  "a call of %s that a parent ends for its child's timeout ends only after the child is closed",
  async (_, alias, end) => {
    const { time, run } = clocked();
    const tool = latch<JsonObject>();
    const made = world({ root: beside(alias), child: ({ call }) => call("a", {}) });
    const { journal, result, settled } = attemptOn(
      { ...made, revisions: tasks(), tools: withTool(made, tool.pass) },
      memoryJournal(),
      run,
    );
    await tool.reached;
    await time.pass(2 * timeoutMs);
    const before = ["open 0", "enter 0", "open 0/0", "open 0/1", "enter 0/0", "open 0/0/0"];
    expect(stored(journal.records)).toEqual(before);
    tool.resolve({});
    expect(await ending(result)).toEqual({ caught: true });
    await settled;
    expect(stored(journal.records)).toEqual([...before, "result 0/0/0", "close 0/0", end, "close 0"]);
    expect(made.ran).toEqual([]);
  },
);

it("no answer that a child's timeout led to is stored if the journal refuses the child's close", async () => {
  const { time, run } = clocked();
  const { journal, held } = holding("close 0/0");
  const made = world({ root: beside("b"), child: untilStopped });
  const { result, settled } = attemptOn({ ...made, revisions: tasks() }, journal, run);
  await time.pass(2 * timeoutMs);
  await held.reached;
  await goOn();
  held.reject(broken);
  expect(await ending(result)).toBe(broken);
  await settled;
  expect(stored(journal.records)).toEqual(["open 0", "enter 0", "open 0/0", "open 0/1", "enter 0/0"]);
});

it("a call of a task that a parent ends for its child's timeout is answered only after the child is closed", async () => {
  const { time, run } = clocked();
  const tool = latch<JsonObject>();
  const root = beside("other");
  const other: Handler = ({ call }) => call("b", {});
  const first = attemptOn({ ...world({ root, other }), revisions: tasks() }, memoryJournal(), run);
  await first.result;
  expect(stored(first.journal.records).slice(4, 7)).toEqual(["enter 0/0", "close 0/0", "enter 0/1"]);
  // As if both had run at once: the other task was entered right after the child, whose entry was not saved.
  const moved = only(first.journal.records, 6).map(one => ({ ...one, position: 5 }));
  const saved = [...only(first.journal.records, 0, 1, 2, 3), ...moved];
  const made = world({ root, other, child: ({ call }) => call("a", {}) });
  const { journal, result, settled } = attemptOn(
    { ...made, revisions: tasks(), tools: withTool(made, tool.pass) },
    memoryJournal(saved),
    run,
  );
  await tool.reached;
  await time.pass(2 * timeoutMs);
  const before = ["open 0", "enter 0", "open 0/0", "open 0/1", "enter 0/1"];
  expect(stored(journal.records).toSorted()).toEqual([...before, "enter 0/0", "open 0/0/0", "open 0/1/0"].toSorted());
  tool.resolve({});
  expect(await ending(result)).toEqual({ caught: true });
  await settled;
  expect(stored(journal.records).slice(-5)).toEqual([
    ...["result 0/0/0", "close 0/0", "result 0/1/0", "close 0/1", "close 0"],
  ]);
  expect(made.ran).toEqual([]);
});

it("a task that had returned keeps its output though its caller is left while it is disposed", async () => {
  const { time, run } = clocked();
  const driver = latch();
  const { root, heard } = hearing(() => Promise.resolve({ caught: true }));
  const made = world({
    root,
    child: ({ call }) => call("other", {}),
    other: () => Promise.resolve({ answer: 1 }),
  });
  const { journal, result, settled } = attemptOn(
    {
      ...made,
      revisions: tasks(),
      disposing: name => (name === "other" ? driver.pass() : Promise.resolve()),
    },
    memoryJournal(),
    run,
  );
  await driver.reached;
  await time.pass(2 * timeoutMs);
  expect(heard).toEqual(once);
  expect(await ending(result)).toEqual({ caught: true });
  expect(outline(journal.records).slice(-3)).toEqual([
    "6 close 0/0/0 succeeded",
    "7 close 0/0 failed",
    "8 close 0 succeeded",
  ]);
  expect(JSON.parse(only(journal.records, 6)[0]?.body ?? "")).toMatchObject({ output: { answer: 1 } });
  driver.resolve(undefined);
  await settled;
});
