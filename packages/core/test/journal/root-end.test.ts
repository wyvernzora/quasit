import { setImmediate } from "node:timers/promises";

import { expect, it, onTestFinished } from "vitest";

import { codes, type Journal, type JsonObject, QuasitError, ReplayError } from "@quasit/core";

import { attemptOn, ending, hostTool, type JournalRecord, memoryJournal, outline } from "../support/journal.js";
import { family, limited, world } from "../support/journal-world.js";
import { runTime } from "../support/run-time.js";
import type { Handler } from "../support/test-run.js";

const timeoutMs = 100;
const timeout = expect.objectContaining({ code: codes.timeout }) as unknown;
const broken = new Error("the journal is broken");

/** Something that a test holds, and that tells when it was reached. */
function latch<T = undefined>() {
  const reached = Promise.withResolvers<undefined>();
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const pass = () => {
    reached.resolve(undefined);
    return promise;
  };
  return { reached: reached.promise, pass, resolve, reject };
}

/** A journal that stores one step, named `<kind> <path>`, only once the test lets it, or fails there. */
function holding(place: string, saved: readonly JournalRecord[] = []) {
  const memory = memoryJournal(saved);
  const held = latch();
  const record: Journal["record"] = async (position, name, step, write) => {
    if (`${step.kind} ${step.path}` === place) {
      await held.pass();
    }
    return memory.record(position, name, step, write);
  };
  return { journal: { ...memory, record }, held };
}

/** What has settled of an evaluation once all that could go on did, by name. */
async function settledOf(run: Pick<ReturnType<typeof attemptOn>, "response" | "result" | "settled">) {
  const done: string[] = [];
  for (const name of ["response", "result", "settled"] as const) {
    const note = () => done.push(name);
    run[name].then(note, note);
  }
  for (let turn = 0; turn < 10; turn++) {
    await setImmediate();
  }
  return done;
}

const revisions = family.map(one => (one.manifest.name === "root" ? limited(one, { timeoutMs }) : one));
const clocked = () => {
  const time = runTime(60_000);
  return { time, run: { clock: time.clock } };
};

const holds = [
  ["opens the root", "opening"],
  ["runs it", "running"],
] as const;

it.each(holds.flatMap(([what, where]) => [undefined, broken].map(error => [what, where, error] as const)))(
  "a driver that ignores its signal as it %s holds neither the notice nor the checked end, at %s, failing: %s",
  async (_, where, error) => {
    const { time, run } = clocked();
    const driver = latch<JsonObject>();
    const { journal, held } = holding("close 0");
    const made = attemptOn(
      {
        ...world({ root: () => (where === "running" ? driver.pass() : Promise.resolve({})) }),
        revisions,
        opening: () => (where === "opening" ? driver.pass() : Promise.resolve()),
      },
      journal,
      run,
    );
    await driver.reached;
    await time.pass(2 * timeoutMs);
    expect(await ending(made.response)).toEqual(timeout);
    await held.reached;
    expect(await settledOf(made)).toEqual(["response"]);
    if (error) {
      held.reject(error);
      expect(await ending(made.result)).toBe(broken);
    } else {
      held.resolve(undefined);
      expect(await ending(made.result)).toEqual(timeout);
      expect(outline(journal.records)).toEqual(["0 open 0", "1 enter 0", "2 close 0 failed"]);
    }
    expect(await settledOf(made)).toEqual(["response", "result"]);
    expect(made.disposed).toEqual([]);
    const { length } = journal.records;
    driver.resolve({ late: true });
    await made.settled;
    expect(made.disposed).toEqual(["root"]);
    expect(journal.records).toHaveLength(length);
    expect(journal.issued.filter(name => name.includes('"kind":"close"')).length).toBeLessThanOrEqual(1);
  },
);

it("a tool that ignores its signal holds the end of the root, but not the notice", async () => {
  const { time, run } = clocked();
  const tool = latch<JsonObject>();
  const root: Handler = ({ call }) => call("a", {});
  const made = attemptOn({ ...world({ root }), revisions, tools: heldTools(tool.pass) }, memoryJournal(), run);
  await tool.reached;
  await time.pass(2 * timeoutMs);
  expect(await ending(made.response)).toEqual(timeout);
  expect(await settledOf(made)).toEqual(["response"]);
  tool.resolve({});
  expect(await ending(made.result)).toEqual(timeout);
  expect(outline(made.journal.records).slice(-2)).toEqual(["3 result 0/0 failed", "4 close 0 failed"]);
});

it("a caller that never looks at the notice is not ended by it", async () => {
  const unhandled: unknown[] = [];
  const note = (error: unknown) => unhandled.push(error);
  process.on("unhandledRejection", note);
  onTestFinished(() => {
    process.off("unhandledRejection", note);
  });
  const { time, run } = clocked();
  const driver = latch<JsonObject>();
  const { result, settled } = attemptOn({ ...world({ root: driver.pass }), revisions }, memoryJournal(), run);
  await driver.reached;
  await time.pass(2 * timeoutMs);
  expect(await ending(result)).toEqual(timeout);
  driver.resolve({});
  await settled;
  await setImmediate();
  expect(unhandled).toEqual([]);
});

it("a limit that stops the root is no notice of its own, and its end does not wait for the driver", async () => {
  const driver = latch<JsonObject>();
  const root: Handler = invocation => {
    try {
      invocation.emit({ type: "progress", text: "x".repeat(2000) });
    } catch {
      // As a driver that goes on all the same.
    }
    return driver.pass();
  };
  const small = family.map(one => limited(one, { maxBytes: 1000 }));
  const { journal, held } = holding("close 0");
  const made = attemptOn({ ...world({ root }), revisions: small }, journal);
  await held.reached;
  expect(await settledOf(made)).toEqual([]);
  held.resolve(undefined);
  const limit = expect.objectContaining({ code: codes.limit }) as unknown;
  expect(await ending(made.result)).toEqual(limit);
  expect(await ending(made.response)).toEqual(limit);
  expect(await settledOf(made)).toEqual(["response", "result"]);
  driver.resolve({});
  await made.settled;
});

/** The tools `a`, which does this, and `b` and `c`, which answer. */
function heldTools(execute: () => Promise<JsonObject>) {
  return [hostTool("t/a", execute), ...(world({}).tools ?? []).slice(1)];
}

/** Goes on whatever its first call ends with, and would make another. */
const swallowing: Handler = async ({ call }) => {
  await call("a", {}).catch(() => undefined);
  await call("b", {}).catch(() => undefined);
  return {};
};

it.each([true, false])("a failure of the journal is the end of the run, with the time over first: %s", async isLate => {
  const { time, run } = clocked();
  const { journal, held } = holding("result 0/0");
  const made = world({ root: swallowing });
  const { response, result, settled } = attemptOn({ ...made, revisions }, journal, run);
  await held.reached;
  if (isLate) {
    await time.pass(2 * timeoutMs);
    expect(await ending(response)).toEqual(timeout);
    held.reject(broken);
  } else {
    held.reject(broken);
    await time.pass(2 * timeoutMs);
    expect(await ending(response)).toBe(broken);
  }
  expect(await ending(result)).toBe(broken);
  await settled;
  expect(made.ran).toEqual([]);
  expect(outline(journal.records)).toEqual(["0 open 0", "1 enter 0", "2 open 0/0"]);
});

it.each([true, false])(
  "a difference from the journal is the end of the run, with the time over first: %s",
  async isLate => {
    const { time, run } = clocked();
    const first = attemptOn({ ...world({ root: swallowing }), revisions }, memoryJournal(), run);
    await first.result;
    const driver = latch<JsonObject>();
    const root: Handler = async ({ call }) => {
      // The saved close is of a root that answered, and the saved call one of `a`.
      await call(isLate ? "a" : "c", {}).catch(() => undefined);
      return driver.pass();
    };
    const again = world({ root });
    const made = attemptOn(
      { ...again, revisions },
      memoryJournal(isLate ? firstCall(first.journal.records) : first.journal.records),
      run,
    );
    await driver.reached;
    await time.pass(3 * timeoutMs);
    const end = await ending(made.result);
    expect(end).toBeInstanceOf(ReplayError);
    if (isLate) {
      expect(await ending(made.response)).toEqual(timeout);
    } else {
      expect(await ending(made.response)).toBe(end);
    }
    driver.resolve({});
    await made.settled;
    expect(again.ran).toEqual([]);
  },
);

/** The root's steps and those of its first call, and then its close where the open of the second was. */
function firstCall(records: readonly JournalRecord[]) {
  const close = records.at(-1);
  return [...records.slice(0, 4), ...(close ? [{ ...close, position: 4 }] : [])];
}

it.each([
  ["answered", "succeeded"],
  ["failed", "failed"],
])("a root that %s in time keeps that as its calls and its driver end after its time", async (how, status) => {
  const { time, run } = clocked();
  const tool = latch<JsonObject>();
  const driver = latch();
  const answer = { answer: 1 };
  const thrown = new QuasitError(codes.provider, "sentinel");
  const root: Handler = async ({ call }) => {
    void call("a", {});
    await tool.reached;
    void call("b", {});
    // One more than it may make.
    void call("c", {});
    if (how === "failed") {
      throw thrown;
    }
    return answer;
  };
  const made = world({ root });
  const limits = { timeoutMs, maxToolCalls: 2 };
  const { journal, ...evaluation } = attemptOn(
    {
      ...made,
      revisions: family.map(one => (one.manifest.name === "root" ? limited(one, limits) : one)),
      tools: heldTools(tool.pass),
      disposing: driver.pass,
    },
    memoryJournal(),
    run,
  );
  await tool.reached;
  await time.pass(2 * timeoutMs);
  expect(await settledOf(evaluation)).toEqual([]);
  // What the driver keeps of its answer or error is not what the run ends with.
  answer.answer = 2;
  Object.assign(thrown, { code: codes.limit });
  tool.resolve({});
  const end = status === "succeeded" ? { answer: 1 } : (expect.objectContaining({ code: codes.provider }) as unknown);
  expect(await ending(evaluation.result)).toEqual(end);
  expect(await ending(evaluation.response)).toEqual(end);
  await driver.reached;
  expect(await settledOf(evaluation)).toEqual(["response", "result"]);
  expect(outline(journal.records)).toEqual([
    "0 open 0",
    "1 enter 0",
    "2 open 0/0",
    "3 result 0/0 cancelled",
    "4 open 0/1",
    "5 result 0/1 cancelled",
    "6 open 0/2",
    "7 result 0/2 failed",
    `8 close 0 ${status}`,
  ]);
  expect(JSON.parse(journal.records.find(({ position }) => position === 7)?.body ?? "")).toMatchObject({
    error: codes.limit,
  });
  expect(made.ran).toEqual([]);
  driver.resolve(undefined);
  await evaluation.settled;
});
