import { rm } from "node:fs/promises";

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

const inFirst = ["0 3", "1 3:4:0:open", "2 3:4:0:enter", "3 3:4:0/0:call"];
const mark = { position: 3, path: "0/0", count: 1 };

/** All that the database holds of the run's steps. */
const storedRows = async (database: string, id: string) =>
  (await asAdmin("SELECT * FROM dbos.operation_outputs WHERE workflow_uuid = $1 ORDER BY function_id", database, [id]))
    .rows as object[];

const storedMarks = async (database: string, id: string) =>
  (await asAdmin("SELECT * FROM quasit_run_interruption WHERE run_id = $1", database, [id])).rows as object[];

/** As if every launch had stayed up for long enough. After two that did not, the next one would hold all runs. */
const forgetLaunches = (database: string) => asAdmin("DELETE FROM quasit_durable_launches", database);

/** A database, and a desk whose first call is not answered while any other is. */
async function world(answers = { first: "1", second: "2", third: "3" }) {
  const stored = await hostedDatabase();
  const desk = await deskOf(answers);
  const { connections } = desk;
  const workspace = await repository(files);
  const admit = (limits = {}) => admitted(stored, workspace, { connections, limits });
  return { database: stored.database, desk, connections, workspace, admit };
}

it("a call that was sent is not sent again, however often the server restarts, and another run goes on", async () => {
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
  await expect(hostedOutput(next, other.id)).resolves.toEqual({ ends: ["answered", "answered", "answered"] });
  expect(calls(desk)).toEqual([...made, "third"]);
  await expect(next.ask("result", run.id)).rejects.toThrow("run_interrupted");
  const marks = await storedMarks(database, run.id);
  expect(marks).toEqual([expect.objectContaining(mark)]);
  await next.kill();
  await forgetLaunches(database);

  const last = await hostedProcess(database, { connections });
  await expect(last.ask("result", run.id)).rejects.toThrow("run_interrupted");
  expect(calls(desk)).toEqual([...made, "third"]);
  expect(await storedRows(database, run.id)).toEqual(saved);
  expect(await storedMarks(database, run.id)).toEqual(marks);
  expect(await storedMarks(database, other.id)).toEqual([]);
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
});

const long = "1".repeat(1_000);

it.each([
  {
    room: "enough",
    maxBytes: 100_000,
    made: ["first", "second", "third"],
    end: '{"ends":["answered","answered","answered"]}',
  },
  // The answer of the second call is too much only together with that of the first.
  { room: "too little", maxBytes: 1_900, made: ["first", "second"], end: "Error: SafeFailure: limit" },
])("a run killed after an answer repeats nothing and still counts it, with $room room", async given => {
  const { maxBytes, made, end } = given;
  const { database, desk, connections, workspace, admit } = await world({ first: long, second: long, third: "3" });
  const run = await admit({ maxBytes });
  const server = await hostedProcess(database, { connections, holdsAfterStep: 4 });
  await startRun(server, run);
  await expect.poll(async () => (await outline(database, run.id)).length, patience).toBe(5);
  const result = { kind: "result", path: "0/0" } as const;
  const { chargedBytes } = (await recordedStep(database, run.id, 4, result)) as { chargedBytes: number };
  expect(chargedBytes).toBeGreaterThan(long.length);
  await server.kill();
  expect(calls(desk)).toEqual(["first"]);
  const saved = await storedRows(database, run.id);
  await rm(workspace.root, { recursive: true });

  const next = await hostedProcess(database, { connections });
  const ended = hostedOutput(next, run.id).then(output => JSON.stringify(output), String);
  expect(await ended).toBe(end);
  expect(calls(desk)).toEqual(made);
  expect((await storedRows(database, run.id)).slice(0, saved.length)).toEqual(saved);
  expect(await storedMarks(database, run.id)).toEqual([]);
});
