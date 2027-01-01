import { expect, it } from "vitest";

import { codes, type Invocation, type JsonObject, QuasitError, type TokenUsage } from "@quasit/core";

import { goOn, latch } from "../support/held.js";
import {
  attempt,
  attemptOn,
  ending,
  issuedAt,
  type JournalRecord,
  memoryJournal,
  outline,
} from "../support/journal.js";
import { limited, recorded, world } from "../support/journal-world.js";
import { type Notes, repeated, told } from "../support/repeating.js";
import { runTime } from "../support/run-time.js";
import type { Handler } from "../support/test-run.js";

const used = (totalTokens: number): TokenUsage => ({ complete: false, totalTokens });

type Send = Parameters<NonNullable<Invocation["ask"]>>[1];

/** Asks as the driver of the task, and says what that uses as an adapter does. */
function asking(invocation: Invocation, n: number, { send, tokens = 10 }: { send?: Send; tokens?: number } = {}) {
  const ask = invocation.ask?.({ target: "p/m", input: { n } }, async issued => {
    invocation.reserveModelRequest?.();
    try {
      return await (send?.(issued) ?? Promise.resolve({ answer: n }));
    } finally {
      invocation.emit({ type: "usage", usage: used(tokens) });
    }
  });
  return ask ?? Promise.reject(new Error("no journal"));
}

const answers = (records: readonly JournalRecord[]) =>
  records.filter(({ name }) => name.includes('"kind":"answer"')).map(({ body }) => JSON.parse(body) as JsonObject);

it("numbers a request among the calls of its task, and sends and takes nothing else when it is repeated", async () => {
  const places: unknown[] = [];
  const make = ({ ran, seen }: Notes) => {
    const note =
      (n: number): Send =>
      issued => {
        ran.push("ask " + String(n));
        places.push(issued);
        return Promise.resolve({ answer: n });
      };
    const root: Handler = async invocation => {
      const first = await asking(invocation, 1, { send: note(1) });
      const a = await invocation.call("a", {});
      const second = await asking(invocation, 2, { send: note(2) });
      const { maxTokens, maxModelRequests } = invocation.limits;
      seen.push({ maxTokens, maxModelRequests });
      return { first, a, second };
    };
    const made = world({ root });
    return { ...made, limits: { maxTokens: 100, maxModelRequests: 5 } };
  };
  const { end, records, seen } = await repeated(make);
  expect(end).toEqual({ output: { first: { answer: 1 }, a: { a: 1 }, second: { answer: 2 } } });
  expect(seen).toEqual([{ maxTokens: 80, maxModelRequests: 3 }]);
  expect(places.slice(0, 2)).toEqual([
    { path: "0/0", at: issuedAt },
    { path: "0/2", at: issuedAt },
  ]);
  expect(outline(records)).toEqual([
    ...["0 open 0", "1 enter 0", "2 ask 0/0", "3 answer 0/0 succeeded", "4 open 0/1", "5 result 0/1 succeeded"],
    ...["6 ask 0/2", "7 answer 0/2 succeeded", "8 close 0 succeeded"],
  ]);
  expect(records[2]?.body).toBe(`{"n":1,"at":${String(issuedAt)}}`);
  expect(answers(records)[0]).toEqual({
    ...{ at: issuedAt, status: "succeeded", output: { answer: 1 }, requests: 1, usage: used(10) },
  });
});

it.each<[string, { maxModelRequests?: number; maxTokens?: number }, object]>([
  ["no request is left", { maxModelRequests: 1 }, { error: codes.limit, requests: 1 }],
  ["it used the last tokens", { maxTokens: 15 }, { error: codes.limit, requests: 1, usage: used(10) }],
])("ends the task again where %s", async (_, limits, answer) => {
  const root: Handler = async invocation => ({
    out: [await told(asking(invocation, 1)), await told(asking(invocation, 2)), await told(invocation.call("a", {}))],
  });
  const { records, ran, end } = await repeated(() => ({ ...world({ root }), limits }));
  expect(ran).toEqual([]);
  expect(end).toEqual({ error: "QuasitError", message: "Task failed: root" });
  expect(answers(records)[1]).toEqual({
    ...{ at: issuedAt, status: "failed", message: expect.any(String) as string },
    ...answer,
  });
});

it("records how a request ended that its task no longer waits for, with what it still said it used", async () => {
  const timeoutMs = 100;
  const time = runTime(60_000);
  const sent = latch<JsonObject>();
  const heard: unknown[] = [];
  let hasEnded = false;
  const child: Handler = async invocation => {
    const reply = asking(invocation, 1, {
      send: async () => {
        await sent.pass();
        hasEnded = true;
        throw new QuasitError(codes.timeout, "stopped");
      },
    });
    return reply.catch((error: unknown) => {
      heard.push((error as QuasitError).code);
      throw error;
    });
  };
  // What the caller asks for itself waits for the task that it left, as its calls do.
  const root: Handler = async invocation => ({
    child: await told(invocation.call("child", {})),
    own: await asking(invocation, 2, { send: () => Promise.resolve({ hasEnded }) }),
  });
  const { revisions, ...made } = world({ root, child });
  const timed = revisions.map(one => (one.manifest.name === "child" ? limited(one, { timeoutMs }) : one));
  const evaluation = attemptOn({ ...made, revisions: timed }, memoryJournal(), { clock: time.clock });
  await sent.reached;
  await time.pass(2 * timeoutMs);
  await goOn();
  expect(heard).toEqual([codes.timeout]);
  expect(answers(evaluation.journal.records)).toEqual([]);
  sent.resolve({});
  await expect(evaluation.result).resolves.toEqual({ child: "Task failed: child", own: { hasEnded: true } });
  const { records } = evaluation.journal;
  expect(answers(records)[0]).toMatchObject({ status: "failed", error: codes.timeout, requests: 1, usage: used(10) });
  expect(records.map(({ position }) => position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(outline(records).slice(4)).toEqual([
    ...["4 ask 0/0/0", "5 answer 0/0/0 failed", "6 close 0/0 failed"],
    ...["7 ask 0/1", "8 answer 0/1 succeeded", "9 close 0 succeeded"],
  ]);
});

it("stops where a request differs from the saved one", async () => {
  const asks =
    (n: number): Handler =>
    invocation =>
      asking(invocation, n);
  const saved = await recorded({ root: asks(1) });
  const { result } = attempt(world({ root: asks(2) }), saved);
  expect(await ending(result)).toMatchObject({ name: "ReplayError" });
});
