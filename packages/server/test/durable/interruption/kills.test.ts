import { expect, it } from "vitest";

import { asAdmin } from "../../support/store/admin.ts";
import {
  admitted,
  calls,
  deskOf,
  hostedDatabase,
  hostedOutput,
  hostedProcess,
  outline,
  patience,
  recordedStep,
  scriptOf,
  startRun,
  statusOf,
} from "../../support/durable/hosted.ts";
import {
  expectNothingDone,
  failed,
  hostToKill,
  interrupted,
  storedMarks,
  storedRows,
} from "../../support/durable/killed.ts";
import { repository } from "../../support/ref-workspace.js";

/** Makes one call after another, whatever they end with. */
const files = scriptOf(
  "jobs/root",
  `const ends: string[] = [];
  for (const call of [tools.first, tools.second, tools.third]) {
    ends.push(await call({}).then(() => "answered", () => "refused"));
  }
  return { ends };`,
  { first: "desk/first", second: "desk/second", third: "desk/third" },
);

const inFirst = ["0 5", "1 5:5:0:open", "2 5:5:0:enter", "3 5:5:0/0:call"];
const mark = { reason: "unanswered_call", position: 3, path: "0/0", count: 1 };

const stoppedInRoot = { reason: "ambiguous_stop", position: 1, path: "0", count: 1 };

/** As if every launch had stayed up for long enough. After two that did not, the next one would hold all runs. */
const forgetLaunches = (database: string) => asAdmin("DELETE FROM quasit_durable_launches", database);

/** A database, and a desk whose first call is not answered while any other is. */
async function world() {
  const stored = await hostedDatabase();
  const desk = await deskOf({ first: "1", second: "2", third: "3" });
  const { connections } = desk;
  const workspace = await repository(files);
  const admit = () => admitted(stored, workspace, { connections });
  return { database: stored.database, desk, connections, admit };
}

it("a call that was sent is not sent again, however often the server restarts, and no other call is made", async () => {
  const { database, desk, connections, admit } = await world();
  desk.hold("first");
  const run = await admit();
  const other = await admit();
  const server = await hostedProcess(database, { connections, holdsBefore: "third" });
  await startRun(server, run);
  await expect.poll(() => calls(desk), patience).toEqual(["first"]);
  await startRun(server, other);
  await expect.poll(async () => (await outline(database, other.id)).length, patience).toBe(7);
  expect(await outline(database, run.id)).toEqual(inFirst);
  await server.kill();
  const saved = await storedRows(database, run.id);
  const made = ["first", "first", "second"];
  expect(calls(desk)).toEqual(made);

  const next = await hostedProcess(database, { connections });
  await expect.poll(() => statusOf(database, run.id), patience).not.toBe("PENDING");
  await expect(next.ask("result", other.id)).rejects.toThrow("run_interrupted");
  expect(calls(desk)).toEqual(made);
  await expect(next.ask("result", run.id)).rejects.toThrow("run_interrupted");
  const marks = await storedMarks(database, run.id);
  expect(marks).toEqual([expect.objectContaining(mark)]);
  await expectNothingDone(next);
  await next.kill();
  await forgetLaunches(database);

  const last = await hostedProcess(database, { connections });
  await expect(last.ask("result", run.id)).rejects.toThrow("run_interrupted");
  expect(calls(desk)).toEqual(made);
  expect(await storedRows(database, run.id)).toEqual(saved);
  expect(await storedMarks(database, run.id)).toEqual(marks);
  expect(await storedMarks(database, other.id)).toEqual([expect.objectContaining(stoppedInRoot)]);
  await expectNothingDone(last);
  expect(await statusOf(database, run.id)).toBe("ERROR");
});

it("a run killed between its mark and its end keeps that mark and then ends", async () => {
  const { database, desk, connections, admit } = await world();
  desk.hold("first");
  const run = await admit();
  const server = await hostedProcess(database, { connections });
  await startRun(server, run);
  await expect.poll(() => calls(desk), patience).toEqual(["first"]);
  await server.kill();
  const saved = await storedRows(database, run.id);

  const marking = await hostedProcess(database, { connections, holdsAfterMark: true });
  await expect.poll(() => storedMarks(database, run.id), patience).toHaveLength(1);
  const marks = await storedMarks(database, run.id);
  expect(marks).toEqual([expect.objectContaining(mark)]);
  expect(await statusOf(database, run.id)).toBe("PENDING");
  await marking.kill();
  await forgetLaunches(database);
  expect(await statusOf(database, run.id)).toBe("PENDING");

  const last = await hostedProcess(database, { connections });
  await expect(last.ask("result", run.id)).rejects.toThrow("run_interrupted");
  expect(await statusOf(database, run.id)).toBe("ERROR");
  expect(await storedMarks(database, run.id)).toEqual(marks);
  expect(await storedRows(database, run.id)).toEqual(saved);
  expect(calls(desk)).toEqual(["first"]);
  await expectNothingDone(last);
});

it("a run killed after an answer is interrupted, and repeats nothing", async () => {
  const host = await hostToKill({ first: "1", second: "2", third: "3" });
  const run = await host.start(files, { after: 4 });
  await host.stopped(run, "4 5:5:0/0:result");
  await host.saved(run, [...inFirst, "4 5:5:0/0:result"]);
  expect(calls(host.desk)).toEqual(["first"]);
  await host.kill();
  expect((await host.decisions()).ends).toEqual([interrupted(stoppedInRoot)]);
});

it("a run killed before it saved anything is carried out by the next server", async () => {
  const { database, desk, connections, admit } = await world();
  desk.hold("list");
  const run = await admit();
  const server = await hostedProcess(database, { connections });
  await startRun(server, run);
  await expect.poll(() => desk.entries, patience).toEqual(["list"]);
  expect(await outline(database, run.id)).toEqual([]);
  expect(await statusOf(database, run.id)).toBe("PENDING");
  await server.kill();

  const next = await hostedProcess(database, { connections });
  expect(await hostedOutput(next, run.id)).toEqual({ ends: ["answered", "answered", "answered"] });
  expect(calls(desk)).toEqual(["first", "second", "third"]);
  expect(await next.ask("asked")).toMatchObject({ tasks: 1, begun: 10 });
  expect(await next.ask("sandboxes")).toBe(1);
  expect(await storedMarks(database, run.id)).toEqual([]);
});

const child = scriptOf("jobs/child", "return {};");
const begun = ["0 5", "1 5:5:0:open", "2 5:5:0:enter"];

it("a call without a result is found though a call made beside it was saved after it", async () => {
  const host = await hostToKill({ first: "1", second: "2" });
  const { desk } = host;
  const both = (other: string) =>
    scriptOf("jobs/root", "return { both: await Promise.all([tools.first({}), tools.other({})]) };", {
      first: "desk/first",
      other,
    });
  const besideTask = await host.start({ ...both("jobs/child"), ...child }, { before: 4 });
  await host.stopped(besideTask, "4 5:5:0/0:result");
  await host.saved(besideTask, [...begun, "3 5:5:0/0:call", "5 5:5:0/1:open"]);
  const besideTool = await host.start(both("desk/second"), { before: 4 });
  await host.stopped(besideTool, "4 5:5:0/0:result");
  await host.saved(besideTool, [...begun, "3 5:5:0/0:call", "5 5:5:0/1:call"]);
  // All were answered, which no saved step says: the second of two tools was called beside the first.
  await expect.poll(() => calls(desk).toSorted(), patience).toEqual(["first", "first", "second"]);
  await host.kill();
  expect((await host.decisions()).ends).toEqual([interrupted(mark), interrupted({ ...mark, count: 2 })]);
});

it("a run whose called tasks were cancelled under it is interrupted by the first of them", async () => {
  const host = await hostToKill({ first: "1" });
  const files = {
    ...scriptOf(
      "jobs/root",
      `const end = (call: Promise<unknown>) => call.then(() => "answered", () => "refused");
      return { one: await end(tools.one({})), two: await end(tools.two({})) };`,
      { one: "jobs/cancelled", two: "jobs/cancelled" },
    ),
    ...scriptOf("jobs/cancelled", "await tools.first({});\nreturn {};", { first: "desk/first" }),
  };
  const run = await host.start(files, { after: 12 });
  await host.stopped(run, "12 5:5:0/1:close");
  await host.saved(run, [
    ...begun,
    ...["3 5:5:0/0:open", "4 5:5:0/0:enter", "5 5:5:0/0/0:call", "6 5:5:0/0/0:result", "7 5:5:0/0:close"],
    ...["8 5:5:0/1:open", "9 5:5:0/1:enter", "10 5:5:0/1/0:call", "11 5:5:0/1/0:result", "12 5:5:0/1:close"],
  ]);
  for (const [step, path] of [
    [6, "0/0/0"],
    [11, "0/1/0"],
  ] as const) {
    const result = await recordedStep(host.database, run, step, { kind: "result", path });
    expect(result).toMatchObject({ status: "succeeded" });
  }
  await host.kill();
  const cancelled = { reason: "cancellation", position: 7, path: "0/0", count: 2 };
  expect((await host.decisions()).ends).toEqual([interrupted(cancelled)]);
});

const ofStep = (step: number) => `WHERE workflow_uuid = $1 AND function_id = ${String(step)}`;
const without = (step: number) => `DELETE FROM dbos.operation_outputs ${ofStep(step)}`;
const breaking = (step: number) =>
  `UPDATE dbos.operation_outputs SET output = replace(output, 'ciphertext\\":\\"', 'ciphertext\\":\\"AAAA') ${ofStep(step)}`;

it("a killed run whose root had ended has no result once a step of it is missing or broken", async () => {
  const host = await hostToKill({ first: "1" });
  const { database } = host;
  const files = {
    ...scriptOf("jobs/root", "return await tools.child({});", { child: "jobs/child" }),
    ...scriptOf("jobs/child", "await tools.first({});\nreturn {};", { first: "desk/first" }),
  };
  const damages = { entry: without(4), seal: breaking(3), answer: without(6) };
  const damaged = new Map<string, string>();
  for (const damage of Object.values(damages)) {
    const run = await host.start(files, { after: 8 });
    await host.stopped(run, "8 5:5:0:close");
    await host.saved(run, [
      ...begun,
      ...["3 5:5:0/0:open", "4 5:5:0/0:enter", "5 5:5:0/0/0:call", "6 5:5:0/0/0:result"],
      ...["7 5:5:0/0:close", "8 5:5:0:close"],
    ]);
    damaged.set(run, damage);
  }
  await host.kill();
  for (const [run, damage] of damaged) {
    expect(await asAdmin(damage, database, [run])).toMatchObject({ rowCount: 1 });
  }
  const { next, ends } = await host.decisions();
  const unanswered = { reason: "unanswered_call", position: 5, path: "0/0/0", count: 1 };
  expect(ends).toEqual([failed("internal"), failed("record_unreadable"), interrupted(unanswered)]);
  expect(next.output()).toContain("The saved steps are not those of one run at position 5: leaf-open of 0/0/0");
});
