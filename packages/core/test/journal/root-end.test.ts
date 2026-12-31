import { setImmediate } from "node:timers/promises";

import { expect, it } from "vitest";

import { codes, type Journal, type JsonObject } from "@quasit/core";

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
