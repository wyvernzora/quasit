import { setImmediate } from "node:timers/promises";

import { expect, it } from "vitest";

import { codes, type HostTool, type JournalStep, type JsonObject, ReplayError } from "@quasit/core";

import { limited } from "../support/journal-world.js";
import { attempt, ending, hostTool, type JournalRecord } from "../support/journal.js";
import { type Handler, task } from "../support/test-run.js";

import {
  chargesByPath,
  expectChargedOnce,
  expectEntries,
  expectIssueOrder,
  expectOwnAnswers,
} from "./observed-calls.js";

const pathOf = (id: unknown) => "0/" + String(id);
/** An object of 64 bytes, or four times as many for each step up. */
const sized = (id: number, step: number) => ({ id, text: "x".repeat(64 * 4 ** step - '{"id":0,"text":""}'.length) });
// Each size is over three times all smaller ones together, so if none is charged more than three times, no other mix of
// them has the same total.
const inputOf = (id: number) => sized(id, id);
const answerTo = (id: unknown) => sized(Number(id), Number(id) + 3);
const calls = [0, 1, 2].map(id => ({ path: pathOf(id), input: inputOf(id), answer: answerTo(id) }));

const caller = task("root", [{ alias: "a", target: "t/a" }]);

/** Evaluate a task that makes all of `calls` at once and waits for them, to the end of all of it. */
async function evaluate(saved: readonly JournalRecord[] = []) {
  const entered: string[] = [];
  const answers: JsonObject[] = [];
  const spent = { bytes: 0, toolCalls: 0 };
  const root: Handler = async invocation => {
    const before = invocation.limits;
    answers.push(...(await Promise.all(calls.map(({ input }) => invocation.call("a", input)))));
    const after = invocation.limits;
    spent.bytes = before.maxBytes - after.maxBytes;
    spent.toolCalls = before.maxToolCalls - after.maxToolCalls;
    return {};
  };
  const tool = hostTool("t/a", ({ id }) => {
    entered.push(pathOf(id));
    return Promise.resolve(answerTo(id));
  });
  const { result, settled, journal } = attempt({ revisions: [caller], handlers: { root }, tools: [tool] }, saved);
  const end = await ending(result);
  await settled;
  return { end, entered, answers, spent, records: journal.records };
}

const stepOf = ({ name }: JournalRecord) => JSON.parse(name) as JournalStep;

/** The journal of a whole evaluation without its end, and with the steps of these calls alone. */
async function savedOf(...paths: string[]) {
  const { records } = await evaluate();
  return records.filter(record => {
    const { kind, path } = stepOf(record);
    return paths.includes(path) || (path === "0" && kind !== "close");
  });
}

it("enters none of the calls issued in one turn when the saved steps of one of them are of another call", async () => {
  const saved = await savedOf("0/1");
  const matching = await evaluate(saved);
  expectEntries(matching.entered, ["0/0", "0/2"]);
  expect(matching.end).toEqual({});

  const other = saved.map(record => ({ ...record, name: record.name.replace('"input":{"id":1,', '"input":{"id":9,') }));
  const differing = await evaluate(other);
  expectEntries(differing.entered, []);
  expect(differing.end).toBeInstanceOf(ReplayError);
});

it("enters nothing that still waits when its caller returns, and waits for what was entered", async () => {
  const log: string[] = [];
  const begun = Promise.withResolvers<undefined>();
  const stopped = Promise.withResolvers<undefined>();
  const answer = Promise.withResolvers<undefined>();
  const execute: HostTool["execute"] = async ({ id }, signal) => {
    log.push("enter " + pathOf(id));
    signal.addEventListener("abort", () => {
      stopped.resolve(undefined);
    });
    begun.resolve(undefined);
    await answer.promise;
    log.push("leave " + pathOf(id));
    return answerTo(id);
  };
  const root: Handler = async ({ call }) => {
    for (const { input } of calls) {
      void call("a", input);
    }
    await begun.promise;
    return { early: true };
  };
  // With room for one call at a time the first one made has it and the others wait, however calls are scheduled.
  const revisions = [limited(caller, { maxConcurrency: 1 })];
  const made = { revisions, handlers: { root }, tools: [hostTool("t/a", execute)] };
  const { result, settled, journal } = attempt(made);
  const ended = result.finally(() => log.push("end"));
  await stopped.promise;
  // Time for the run to end, if it did not wait for the tool.
  await setImmediate();
  await setImmediate();
  expect(log).toEqual(["enter 0/0"]);

  answer.resolve(undefined);
  expect(await ending(ended)).toEqual({ early: true });
  await settled;
  expect(log).toEqual(["enter 0/0", "leave 0/0", "end"]);
  expectIssueOrder(journal.records, calls);
  expect(chargesByPath(journal.records)).toEqual(
    calls.map(({ path }) => ({ path, status: "cancelled", error: codes.cancelled, chargedBytes: 0 })),
  );
});

it.each<[string, string[], string[]]>([
  ["nothing", [], ["0/0", "0/1", "0/2"]],
  ["the first call", ["0/0"], ["0/1", "0/2"]],
  ["a later call alone", ["0/1"], ["0/0", "0/2"]],
  ["the last call alone", ["0/2"], ["0/0", "0/1"]],
  ["every call", ["0/0", "0/1", "0/2"], []],
])("answers each call with its own answer and charges it once when %s is saved", async (_, paths, fresh) => {
  const { end, entered, answers, spent, records } = await evaluate(await savedOf(...paths));
  expect(end).toEqual({});
  expectIssueOrder(records, calls);
  expectOwnAnswers(answers, calls);
  expectEntries(entered, fresh);
  expectChargedOnce(records, spent, calls);
});
