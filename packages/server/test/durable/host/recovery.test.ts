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
import { interruptions } from "../../support/durable/recorded.ts";
import { repository } from "../../support/ref-workspace.js";

const caught = `const end = (call: Promise<unknown>) => call.then(() => "answered", () => "refused");`;

/** A child that calls two tools of the desk, a third such call, and then two calls at once that need no server. */
const files = {
  ...scriptOf(
    "jobs/root",
    `${caught}
    const step = await tools.step({});
    const third = await end(tools.third({}));
    const last = await Promise.all([tools.last({ n: 1 }), tools.last({ n: 2 })]);
    return { step, third, last };`,
    { step: "jobs/step", third: "desk/third", last: "jobs/last" },
  ),
  ...scriptOf(
    "jobs/step",
    `${caught}
    return { first: await end(tools.first({})), second: await end(tools.second({})) };`,
    { first: "desk/first", second: "desk/second" },
  ),
  ...scriptOf("jobs/last", "return { n: input.n * 10 };"),
};

const whole = [
  ...["0 4", "1 4:4:0:open", "2 4:4:0:enter", "3 4:4:0/0:open", "4 4:4:0/0:enter"],
  ...["5 4:4:0/0/0:call", "6 4:4:0/0/0:result", "7 4:4:0/0/1:call", "8 4:4:0/0/1:result", "9 4:4:0/0:close"],
  ...["10 4:4:0/1:call", "11 4:4:0/1:result"],
  ...["12 4:4:0/2:open", "13 4:4:0/3:open", "14 4:4:0/2:enter", "15 4:4:0/2:close"],
  ...["16 4:4:0/3:enter", "17 4:4:0/3:close", "18 4:4:0:close"],
];

/** All that the library stored of each step but when. */
async function storedOutputs(database: string, id: string) {
  const query =
    "SELECT function_name, output FROM dbos.operation_outputs WHERE workflow_uuid = $1 ORDER BY function_id";
  return (await asAdmin(query, database, [id])).rows as object[];
}

it.each([
  { during: "the list before its first call", held: "list", saved: 6, made: [], open: { position: 5, path: "0/0/0" } },
  {
    during: "the second call of its child",
    held: "second",
    saved: 8,
    made: ["first", "second"],
    open: { position: 7, path: "0/0/1" },
  },
  {
    during: "the call after its child",
    held: "third",
    saved: 11,
    made: ["first", "second", "third"],
    open: { position: 10, path: "0/1" },
  },
])("a run killed during $during ends as interrupted and makes no call", async ({ held, saved, made, open }) => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const desk = await deskOf({ first: "1", second: "2", third: "3" });
  const { connections } = desk;
  const run = await admitted(stored, await repository(files), { connections });
  // The first list is that of the discovery.
  const nth = held === "list" ? 2 : 1;
  desk.hold(held, nth);
  const server = await hostedProcess(database, { connections });
  await startRun(server, run);
  await expect.poll(() => desk.entries.filter(entry => entry === held), patience).toHaveLength(nth);
  await expect.poll(() => outline(database, run.id), patience).toEqual(whole.slice(0, saved));
  await server.kill();
  const before = await storedOutputs(database, run.id);
  await desk.stop();

  const next = await hostedProcess(database, { connections });
  await expect(next.ask("result", run.id)).rejects.toThrow("run_interrupted");
  expect(await statusOf(database, run.id)).toBe("ERROR");
  expect(await interruptions(database, run.id)).toEqual([{ ...open, count: 1 }]);
  expect(calls(desk)).toEqual(made);
  expect(await storedOutputs(database, run.id)).toEqual(before);
  expect(await next.ask("asked")).toEqual({ tasks: 0, saved: 1, begun: 0 });
  expect(await next.ask("leases")).toEqual({ acquired: 0, released: 0 });
});

it.each([
  { after: "its discovery", next: "first", saved: 5, made: [], step: { first: "refused", second: "refused" } },
  {
    after: "a call of its child",
    next: "second",
    saved: 7,
    made: ["first"],
    step: { first: "answered", second: "refused" },
  },
  {
    after: "the close of its child",
    next: "third",
    saved: 10,
    made: ["first", "second"],
    step: { first: "answered", second: "answered" },
  },
])("a run killed after $after, with no call open, goes on without its server", async ({ next, saved, made, step }) => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const desk = await deskOf({ first: "1", second: "2", third: "3" });
  const { connections } = desk;
  const run = await admitted(stored, await repository(files), { connections });
  const server = await hostedProcess(database, { connections, holdsBefore: next });
  await startRun(server, run);
  await expect.poll(() => outline(database, run.id), patience).toEqual(whole.slice(0, saved));
  await server.kill();
  const before = await storedOutputs(database, run.id);
  await desk.stop();

  const later = await hostedProcess(database, { connections });
  await expect.poll(() => statusOf(database, run.id), patience).toBe("SUCCESS");
  const last = [{ n: 10 }, { n: 20 }];
  await expect(hostedOutput(later, run.id)).resolves.toEqual({ step, third: "refused", last });
  expect(calls(desk)).toEqual(made);
  expect(await recordedStep(database, run.id, 9, { kind: "close", path: "0/0" })).toMatchObject({ output: step });
  expect(await outline(database, run.id)).toEqual(whole);
  expect((await storedOutputs(database, run.id)).slice(0, saved)).toEqual(before);
});

it("a run that was not killed records the same steps", async () => {
  const stored = await hostedDatabase();
  const desk = await deskOf({ first: "1", second: "2", third: "3" });
  const { connections } = desk;
  const run = await admitted(stored, await repository(files), { connections });
  const server = await hostedProcess(stored.database, { connections });
  await startRun(server, run);
  const step = { first: "answered", second: "answered" };
  const output = { step, third: "answered", last: [{ n: 10 }, { n: 20 }] };
  await expect(hostedOutput(server, run.id)).resolves.toEqual(output);
  expect(desk.entries).toEqual(["list", "list", "first", "list", "second", "list", "third"]);
  expect(await outline(stored.database, run.id)).toEqual(whole);
});
