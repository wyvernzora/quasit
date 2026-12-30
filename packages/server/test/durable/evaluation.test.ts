import { expect, it, onTestFinished, vi } from "vitest";

import { asAdmin, randomName } from "../support/store/database.js";
import { durableProcess } from "../support/durable/child.ts";
import { envelopeOf, outputOf } from "../support/durable/evaluated.ts";
import { executed, hold, interruptions, release, storedRun, storedSteps } from "../support/durable/recorded.ts";
import { durableTest } from "../support/durable/test.ts";

const patience = { timeout: 10_000 };
const answered = ["first", "inner"];
const beforeSecond = [...answered, "second"];
const answers = [
  { from: "first", input: { text: "a", argument: "as before" } },
  { from: "inner", input: { text: "a" } },
  { from: "second", input: { text: "a" } },
];

/** What the task that makes its calls at once is answered. */
const together = [
  { from: "first", input: { text: "a" } },
  { from: "second", input: { text: "a" } },
  { from: "inner", input: { text: "a", argument: "as before" } },
];

/** A process with a run, named `one`, of the task, in which no second tool ends. */
async function serverHolding(database: string, task: string) {
  const server = durableProcess();
  await server.ask("open", database);
  await server.ask("ready");
  await hold(database, "one");
  await server.ask("start", "one", { input: await envelopeOf("one", task, { text: "a" }) });
  return server;
}

/** A process with a run of the root task that is held in its second tool, where two calls are already saved. */
async function serverInSecondTool(database: string) {
  const server = await serverHolding(database, "root");
  await expect.poll(() => executed(database, "one"), patience).toEqual(beforeSecond);
  await expect.poll(() => storedSteps(database, "one"), patience).toHaveLength(11);
  return server;
}

/** Kill a run of the root task between its calls: all that it made were answered, and it has yet to make its last. */
async function killedBetweenCalls(database: string) {
  const server = durableProcess();
  await server.ask("open", database);
  await server.ask("ready");
  await hold(database, "one before second");
  await server.ask("start", "one", { input: await envelopeOf("one", "root", { text: "a" }) });
  await expect.poll(() => storedSteps(database, "one"), patience).toHaveLength(10);
  await server.kill();
  expect(await executed(database, "one")).toEqual(answered);
  await release(database, "one before second");
}

async function relaunched(database: string, variables: Record<string, string> = {}) {
  const next = durableProcess(variables);
  await next.ask("reopen", database);
  await next.ask("ready");
  return next;
}

it("a run killed between two calls goes on with the second and ends as one that was not", async () => {
  const database = randomName("quasit_test");
  await killedBetweenCalls(database);
  const saved = await storedSteps(database, "one");
  const next = await relaunched(database);
  const output = await outputOf("one", await next.ask("result", "one"));
  expect(output).toEqual({ text: "a", answers });
  expect(await executed(database, "one")).toEqual(beforeSecond);
  const steps = await storedSteps(database, "one");
  expect(steps).toHaveLength(13);
  expect(steps.slice(0, 10)).toEqual(saved);

  await next.ask("start", "two", { input: await envelopeOf("two", "root", { text: "a" }) });
  expect(await outputOf("two", await next.ask("result", "two"))).toEqual(output);
});

/** Kill a run that issued three calls at once, in the second of them: the open of the third is saved already. */
async function killedWithGap(database: string) {
  const server = await serverHolding(database, "parallel");
  const saved = async () => (await storedSteps(database, "one")).map(([step]) => step);
  await expect.poll(() => executed(database, "one"), patience).toEqual(["first", "second"]);
  // The discovery and the root's open and entry, then an open and a result of each call.
  await expect.poll(saved, patience).toEqual([0, 1, 2, 3, 4, 5, 7]);
  await server.kill();
  expect(await saved()).toEqual([0, 1, 2, 3, 4, 5, 7]);
  await release(database, "one");
}

it("a run killed with a gap in what it saved ends as interrupted, and other runs go on", async () => {
  const database = randomName("quasit_test");
  await killedWithGap(database);
  const saved = await storedSteps(database, "one");
  const next = await relaunched(database);
  await expect(next.ask("result", "one")).rejects.toThrow("run_interrupted");
  expect(await next.ask("events")).toEqual(["threw SafeFailure: run_interrupted"]);
  expect(await executed(database, "one")).toEqual(["first", "second"]);
  expect(await storedSteps(database, "one")).toEqual(saved);
  expect(await interruptions(database, "one")).toEqual([{ position: 5, path: "0/1", count: 2 }]);

  await next.ask("start", "two", { input: await envelopeOf("two", "parallel", { text: "a" }) });
  expect(await outputOf("two", await next.ask("result", "two"))).toEqual({ text: "a", answers: together });
});

it("a run whose call changed stops before any new tool, though its task goes on, and ends as internal", async () => {
  const database = randomName("quasit_test");
  await killedBetweenCalls(database);
  const next = await relaunched(database, { QUASIT_TEST_ARGUMENT: "changed" });
  await expect(next.ask("result", "one")).rejects.toThrow("internal");
  expect(await executed(database, "one")).toEqual(answered);
  // The run ended only once its task had.
  expect(await next.ask("events")).toEqual(["disposed root", "threw SafeFailure: internal"]);
  const reason = "The evaluation differs from its journal at position 2: open of 0/0";
  const line = { level: "error", msg: "run not repeatable", code: "replay_mismatch", runId: "one", reason };
  await expect.poll(() => next.output(), patience).toContain(JSON.stringify(line));
  expect(await interruptions(database, "one")).toEqual([]);
});

it.each([
  ["without their first", "DELETE FROM dbos.operation_outputs WHERE function_id = 0"],
  ["with another first", "UPDATE dbos.operation_outputs SET function_name = 'other' WHERE function_id = 0"],
])("saved steps %s are refused before anything else", async (_, change) => {
  const database = randomName("quasit_test");
  await killedBetweenCalls(database);
  await asAdmin(change, database);
  const saved = await storedSteps(database, "one");
  const next = await relaunched(database);
  await expect(next.ask("result", "one")).rejects.toThrow("internal");
  expect(await next.ask("events")).toEqual(["threw SafeFailure: internal"]);
  expect(await executed(database, "one")).toEqual(answered);
  expect(await storedSteps(database, "one")).toEqual(saved);
  await expect.poll(() => next.output(), patience).toContain('"code":"replay_mismatch"');
});

it("a saved result that holds another call's ends the run as unreadable", async () => {
  const database = randomName("quasit_test");
  await killedBetweenCalls(database);
  // Steps 4 and 8 are the results of the calls of `first` and `inner`.
  const moved = "(SELECT output FROM dbos.operation_outputs WHERE function_id = 8)";
  const { rowCount } = await asAdmin(
    `UPDATE dbos.operation_outputs SET output = ${moved} WHERE function_id = 4 AND function_name LIKE '%:0/0:result:%'`,
    database,
  );
  expect(rowCount).toBe(1);
  const next = await relaunched(database);
  await expect(next.ask("result", "one")).rejects.toThrow("record_unreadable");
  expect(await executed(database, "one")).toEqual(answered);
});

it("a run cancelled while its task makes no call stays cancelled, and its next call is not made", async () => {
  const database = randomName("quasit_test");
  const server = await serverHolding(database, "waiting");
  await expect.poll(() => storedSteps(database, "one"), patience).toHaveLength(3);
  await server.ask("cancel", "one");
  await release(database, "one");
  await expect.poll(() => server.ask("events"), patience).toHaveLength(2);
  expect(await server.ask("events")).toEqual(["disposed waiting", "threw Error: Workflow one has been cancelled"]);
  expect(await storedRun(database, "one")).toMatchObject({ status: "CANCELLED" });
  expect(await executed(database, "one")).toEqual([]);
  expect(server.output()).not.toContain("run not evaluated");
});

it("a run cancelled during a call stays cancelled", async () => {
  const database = randomName("quasit_test");
  const server = await serverInSecondTool(database);
  await server.ask("cancel", "one");
  await release(database, "one");
  await expect.poll(() => server.ask("events"), patience).toHaveLength(3);
  // The library takes a cancelled run from its execution.
  expect(await server.ask("events")).toContain("threw Error: Workflow one is no longer owned by this execution");
  expect(await storedRun(database, "one")).toMatchObject({ status: "CANCELLED" });
  expect(server.output()).not.toContain("run not evaluated");
});

it("a run that another execution took over is not ended by the one that lost it", async () => {
  const database = randomName("quasit_test");
  const server = await serverInSecondTool(database);
  await asAdmin("UPDATE dbos.workflow_status SET owner_xid = 'another'", database);
  await release(database, "one");
  await expect.poll(() => server.ask("events"), patience).toHaveLength(3);
  expect(await server.ask("events")).toContain("threw Error: Workflow one is no longer owned by this execution");
  expect(await storedRun(database, "one")).toMatchObject({ status: "PENDING" });
  expect(server.output()).not.toContain("run not evaluated");
});

it("a close stops the call under way and leaves the run pending until the next launch, which interrupts it", async () => {
  const database = randomName("quasit_test");
  const server = await serverInSecondTool(database);
  await server.ask("closeRuns", "1000");
  expect(await executed(database, "one")).toEqual([...beforeSecond, "second stopped"]);
  expect(await storedRun(database, "one")).toMatchObject({ status: "PENDING", completed_at: null });
  // Its tasks ended, and the run itself threw nothing.
  expect(await server.ask("events")).toEqual(["disposed nested", "disposed root"]);
  expect(await storedSteps(database, "one")).toHaveLength(11);
  expect(server.output()).not.toContain("run not evaluated");
  await server.kill();
  await release(database, "one");
  const next = await relaunched(database);
  await expect(next.ask("result", "one")).rejects.toThrow("run_interrupted");
  expect(await executed(database, "one")).toEqual([...beforeSecond, "second stopped"]);
  expect(await interruptions(database, "one")).toEqual([{ position: 10, path: "0/2", count: 1 }]);
});

durableTest("a run over its limit fails as that, also when its own input is", async ({ durable }) => {
  const runs = durable.runs();
  runs.ready();
  const started = { timeoutMs: 600_000, attributes: {} };
  const small = await envelopeOf("small", "failing", { text: "a" }, { maxBytes: 20 });
  await runs.start({ id: "small", input: small, ...started });
  await expect(runs.result("small")).rejects.toThrow("limit");
  const large = await envelopeOf("large", "failing", { text: "a".repeat(100_000) }, { maxBytes: 10 });
  await runs.start({ id: "large", input: large, ...started });
  await expect(runs.result("large")).rejects.toThrow("limit");
  expect(await executed(durable.database, "large")).toEqual([]);
});

durableTest.for([
  ["detached", "internal", "record_outside_run", "a call or a drained report came from outside the run's context"],
  ["oversized", "record_too_large", "record_too_large", "a record is over its ceiling"],
] as const)("a run that its journal ended has a line in the log: %s", async (given, { durable }) => {
  const [task, stored, code, reason] = given;
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  onTestFinished(() => {
    log.mockRestore();
  });
  const runs = durable.runs();
  runs.ready();
  const input = await envelopeOf(task, task, { text: "a" }, { maxBytes: 10_000 });
  await runs.start({ id: task, input, timeoutMs: 600_000, attributes: {} });
  await expect(runs.result(task)).rejects.toThrow(stored);
  const line = { level: "error", msg: "run not evaluated", runId: task, code, reason };
  expect(log.mock.calls).toEqual([[JSON.stringify(line)]]);
  expect(await executed(durable.database, task)).toEqual([]);
});

durableTest("an output may be larger than the room of a record beside its values", async ({ durable }) => {
  const runs = durable.runs();
  runs.ready();
  const input = { text: "a".repeat(100_000) };
  const envelope = await envelopeOf("wide", "nested", input);
  await runs.start({ id: "wide", input: envelope, timeoutMs: 600_000, attributes: {} });
  const output = runs.result("wide").then(result => outputOf("wide", result));
  await expect(output).resolves.toEqual({ from: "inner", input });
});
