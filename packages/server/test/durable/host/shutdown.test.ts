import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, it, vi } from "vitest";

import type { HostTool } from "@quasit/core";

import { longGraceMs, promptly, shutDowns } from "../../support/durable/closing.ts";
import { toolOf } from "../../support/durable/graph.ts";
import {
  admitted,
  calls,
  deskOf,
  type Hosted,
  hostedDatabase,
  hostedOutput,
  hostedProcess,
  outline,
  patience,
  scriptOf,
  startRun,
  statusOf,
} from "../../support/durable/hosted.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { interruptions } from "../../support/durable/recorded.ts";
import { type Scripted, scripted } from "../../support/durable/scripted.ts";
import { startHere } from "../../support/durable/started-here.ts";
import { durableTest } from "../../support/durable/test.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { asAdmin } from "../../support/store/admin.ts";
import { repository } from "../../support/ref-workspace.js";

/** Tells what its one call ended with, also a call that a close would have ended. */
const files = scriptOf(
  "jobs/root",
  `return { first: await tools.first({}).then(() => "answered", () => "refused") };`,
  { first: "desk/first" },
);
const answered = { first: "answered" };

const graceMs = String(longGraceMs);

it("a close while the sources of a run are asked leaves the run to the next launch, which asks them", async () => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const desk = await deskOf({ first: "1" });
  const { connections } = desk;
  const run = await admitted(stored, await repository(files), { connections });
  desk.hold("list");
  const server = await hostedProcess(database, { connections });
  await startRun(server, run);
  await expect.poll(() => desk.entries, patience).toEqual(["list"]);
  await promptly(server.ask("closeRuns", graceMs));
  expect(await statusOf(database, run.id)).toBe("PENDING");
  expect(await outline(database, run.id)).toEqual([]);
  expect(await server.ask("leases")).toEqual({ acquired: 1, released: 1 });
  expect(await server.ask("events")).toEqual([]);
  expect(server.output()).not.toContain('"level"');
  await server.kill();
  desk.release("list");
  const next = await hostedProcess(database, { connections });
  await expect(hostedOutput(next, run.id)).resolves.toEqual(answered);
  expect(calls(desk)).toEqual(["first"]);
});

it("a close while a run waits for its stored tasks ends the wait and leaves the run to the next launch", async () => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const desk = await deskOf({ first: "1" });
  const { connections } = desk;
  const run = await admitted(stored, await repository(files), { connections });
  const server = await hostedProcess(database, { connections, schedule: { soonMs: [], slowMs: 600_000 } });
  const unlock = await holdLock(database, "BEGIN; LOCK TABLE quasit_task_revisions");
  await startRun(server, run);
  await expect.poll(() => server.output(), patience).toContain('"code":"stored_tasks_unavailable"');
  await promptly(server.ask("closeRuns", graceMs));
  expect(await statusOf(database, run.id)).toBe("PENDING");
  expect(await server.ask("events")).toEqual([]);
  expect(server.output()).not.toContain('"level":"error"');
  await server.kill();
  await unlock();
  const next = await hostedProcess(database, { connections });
  await expect(hostedOutput(next, run.id)).resolves.toEqual(answered);
});

/** Refuse the step of this number, as a server does whose connection is lost, until the function returned is called. */
async function refuseStep(database: string, step: number) {
  await asAdmin(
    `CREATE SEQUENCE refusals;
     CREATE FUNCTION refuse_for_test() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN PERFORM nextval('refusals'); RAISE EXCEPTION 'Lost' USING ERRCODE = '08006'; END $$;
     CREATE TRIGGER refuse_for_test BEFORE INSERT ON dbos.operation_outputs
       FOR EACH ROW WHEN (NEW.function_id = ${String(step)}) EXECUTE FUNCTION refuse_for_test()`,
    database,
  );
  const isRefused = async () => (await asAdmin("SELECT is_called FROM refusals", database)).rows[0] as unknown;
  const accept = () => asAdmin("DROP TRIGGER refuse_for_test ON dbos.operation_outputs", database);
  return { isRefused, accept };
}

it.each([
  { what: "the entry of the root", number: 2, step: "2 4:4:0:enter", made: [] },
  { what: "the result of a call that has ended", number: 4, step: "4 4:4:0/0:result", made: ["first"] },
])("a close waits until $what is stored, also when that is tried again", async ({ number, step, made }) => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const desk = await deskOf({ first: "1" });
  const { connections } = desk;
  const run = await admitted(stored, await repository(files), { connections });
  const server = await hostedProcess(database, { connections });
  const { isRefused, accept } = await refuseStep(database, number);
  await startRun(server, run);
  await expect.poll(isRefused, patience).toEqual({ is_called: true });
  const closed = server.ask("closeRuns", graceMs);
  await accept();
  expect(await promptly(closed)).toEqual({ status: "stopped" });
  expect(await outline(database, run.id)).toContain(step);
  expect(await statusOf(database, run.id)).toBe("PENDING");
  await server.ask("launch");
  await server.ask("ready");
  await expect(server.ask("result", run.id)).rejects.toThrow("run_interrupted");
  const stopped = { reason: "ambiguous_stop", position: 1, path: "0", count: 1 };
  expect(await interruptions(database, run.id)).toEqual([stopped]);
  expect(calls(desk)).toEqual(made);
});

/** A tool whose calls end when the test says, whatever their signal does, and the calls that heard theirs abort. */
function deafTool(name = "desk/first") {
  const waiting: PromiseWithResolvers<undefined>[] = [];
  const aborted: string[] = [];
  const execute: HostTool["execute"] = async (_, signal) => {
    signal.addEventListener("abort", () => {
      aborted.push(name);
    });
    const gate = Promise.withResolvers<undefined>();
    waiting.push(gate);
    await gate.promise;
    return { from: name };
  };
  return { tool: toolOf(name, { execute }), waiting, aborted };
}

/** A run of a task that calls this one tool, once the call has reached it. */
async function runCalling(durable: DurableWorker, stored: Hosted, { connections }: Scripted, target: string) {
  const files = scriptOf("jobs/root", "return await tools.only({});", { only: target });
  const run = await admitted(stored, await repository(files), { identity: connections.identity });
  await startHere(durable, run, { revisions: stored.revisions, connections });
  await expect.poll(() => outline(durable.database, run.id), patience).toHaveLength(4);
  return run.id;
}

durableTest("a close ends once its only work has stopped, and the run is left as it was", async ({ durable }) => {
  const order: string[] = [];
  const execute = vi.fn<HostTool["execute"]>(
    (_, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          order.push("stopped");
          reject(new Error("stopped"));
        });
      }),
  );
  const world = scripted({ desk: [toolOf("desk/first", { execute })] });
  const id = await runCalling(durable, await hostedDatabase(), world, "desk/first");
  await expect.poll(() => execute.mock.calls, patience).toHaveLength(1);
  const before = await outline(durable.database, id);
  shutDowns().mockImplementationOnce(options => {
    order.push(`shut down with ${String(world.leases.acquired - world.leases.released)} leases`);
    return DBOS.shutdown(options);
  });
  expect(await promptly(durable.runs().close(longGraceMs))).toEqual({ status: "stopped" });
  expect(order).toEqual(["stopped", "shut down with 0 leases"]);
  expect(await outline(durable.database, id)).toEqual(before);
  expect(await statusOf(durable.database, id)).toBe("PENDING");

  await durable.launch();
  durable.runs().ready();
  await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
  expect(execute).toHaveBeenCalledOnce();
});

durableTest("a tool that ignores the close holds it, also once another run has stopped", async ({ durable }) => {
  const stored = await hostedDatabase();
  const prompt = deafTool("desk/prompt");
  const deaf = deafTool("desk/deaf");
  const world = scripted({ desk: [prompt.tool, deaf.tool] });
  await runCalling(durable, stored, world, "desk/prompt");
  await runCalling(durable, stored, world, "desk/deaf");
  await expect.poll(() => [prompt, deaf].map(({ waiting }) => waiting.length), patience).toEqual([1, 1]);
  const shutDown = shutDowns();
  const closed = durable.runs().close(longGraceMs);
  expect([prompt.aborted, deaf.aborted]).toEqual([["desk/prompt"], ["desk/deaf"]]);
  prompt.waiting[0]?.resolve(undefined);
  await expect.poll(() => world.leases, patience).toEqual({ acquired: 4, released: 3 });
  // By then all that waited for no more than this tool has gone on.
  await new Promise(setImmediate);
  expect(shutDown).not.toHaveBeenCalled();
  deaf.waiting[0]?.resolve(undefined);
  await promptly(closed);
  expect(world.leases).toEqual({ acquired: 4, released: 4 });
  await durable.launch();
  durable.runs().ready();
});

durableTest(
  "a close keeps the results of calls that end just before it, however many there are",
  async ({ durable }) => {
    const stored = await hostedDatabase();
    const { tool, waiting } = deafTool();
    const world = scripted({ desk: [tool] });
    // More than the library has sessions.
    const ids = await Promise.all(Array.from({ length: 10 }, () => runCalling(durable, stored, world, "desk/first")));
    await expect.poll(() => waiting, patience).toHaveLength(10);
    for (const { resolve } of waiting) {
      resolve(undefined);
    }
    await new Promise(setImmediate);
    expect(await promptly(durable.runs().close(longGraceMs))).toEqual({ status: "stopped" });
    for (const id of ids) {
      expect(await outline(durable.database, id)).toContain("4 4:4:0/0:result");
    }
    await durable.launch();
    durable.runs().ready();
    await expect
      .poll(() => Promise.all(ids.map(id => statusOf(durable.database, id))), patience)
      .not.toContain("PENDING");
    expect(waiting).toHaveLength(10);
  },
);

durableTest("the process launches again only once what a close cut off has stopped", async ({ durable }) => {
  const { tool, waiting } = deafTool();
  const world = scripted({ desk: [tool] });
  const id = await runCalling(durable, await hostedDatabase(), world, "desk/first");
  await expect.poll(() => waiting, patience).toHaveLength(1);
  const before = await outline(durable.database, id);
  expect(await durable.runs().close(0)).toEqual({ status: "abandoned", count: 1 });
  const refused = "This process already has durable runs open";
  await expect(durable.launch()).rejects.toThrow(refused);
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  waiting[0]?.resolve(undefined);
  await expect.poll(() => durable.launch().then(() => "launched", String), patience).toBe("launched");
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
  await expect(durable.launch()).rejects.toThrow(refused);
  expect(await outline(durable.database, id)).toEqual(before);
  durable.runs().ready();
  await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
  expect(waiting).toHaveLength(1);
});

durableTest(
  "a tool that goes on after a close keeps its connection, and neither its answer nor its run is taken up",
  async ({ durable }) => {
    const stored = await hostedDatabase();
    const { tool, waiting, aborted } = deafTool();
    const world = scripted({ desk: [tool] });
    const { connections, leases } = world;
    const run = await admitted(stored, await repository(files), { identity: connections.identity });
    await startHere(durable, run, { revisions: stored.revisions, connections });
    await expect.poll(() => waiting, patience).toHaveLength(1);
    const before = ["0 4", "1 4:4:0:open", "2 4:4:0:enter", "3 4:4:0/0:call"];
    expect(await outline(durable.database, run.id)).toEqual(before);

    const closed = durable.runs().close(2_000);
    await expect.poll(() => aborted, patience).toEqual(["desk/first"]);
    // By then all that an abort ends without waiting for the tool has ended.
    await new Promise(setImmediate);
    expect(leases).toEqual({ acquired: 2, released: 1 });
    waiting[0]?.resolve(undefined);
    await expect.poll(() => leases, patience).toEqual({ acquired: 2, released: 2 });
    await closed;
    expect(await outline(durable.database, run.id)).toEqual(before);
    expect(await statusOf(durable.database, run.id)).toBe("PENDING");

    await durable.launch();
    durable.runs().ready();
    await expect.poll(() => statusOf(durable.database, run.id), patience).toBe("ERROR");
    await expect(durable.runs().result(run.id)).rejects.toThrow("run_interrupted");
    expect(waiting).toHaveLength(1);
    expect(leases).toEqual({ acquired: 2, released: 2 });
    expect(await outline(durable.database, run.id)).toEqual(before);
  },
);
