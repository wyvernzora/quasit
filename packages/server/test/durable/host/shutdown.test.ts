import { DBOS } from "@dbos-inc/dbos-sdk";
import { dbRetryConfig } from "@dbos-inc/dbos-sdk/internal/utils";
import { expect, it, onTestFinished, vi } from "vitest";

import type { HostTool } from "@quasit/core";

import { cutOff, longGraceMs, promptly, shortGraceMs, shutDowns } from "../../support/durable/closing.ts";
import { deafTool } from "../../support/durable/deaf-tool.ts";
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
import { type Scripted, scripted } from "../../support/durable/scripted.ts";
import { startHere } from "../../support/durable/started-here.ts";
import { durableTest } from "../../support/durable/test.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { asAdmin } from "../../support/store/admin.ts";
import { repository } from "../../support/ref-workspace.js";

/** Tells what its one call ended with, also a call that was stopped. */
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
  const accept = async () => {
    await asAdmin("DROP FUNCTION IF EXISTS refuse_for_test CASCADE; DROP SEQUENCE IF EXISTS refusals", database);
  };
  return { isRefused, accept };
}

/** Let the library try again at once what the database refused, until the function returned is called. */
function retryingSoon() {
  const given = { ...dbRetryConfig };
  Object.assign(dbRetryConfig, { initialBackoffSec: 0.05, maxBackoffSec: 0.05 });
  return () => {
    Object.assign(dbRetryConfig, given);
  };
}

/** A run of a task that calls this one tool, once the call has reached it. */
async function runCalling(durable: DurableWorker, stored: Hosted, { connections }: Scripted, target: string) {
  const files = scriptOf("jobs/root", "return await tools.only({});", { only: target });
  const run = await admitted(stored, await repository(files), { identity: connections.identity });
  await startHere(durable, run, { revisions: stored.revisions, connections });
  await expect.poll(() => outline(durable.database, run.id), patience).toHaveLength(4);
  return run.id;
}

durableTest(
  "a close ends once the only work it cut off has stopped, and the run is left as it was",
  async ({ durable }) => {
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
    expect(await promptly(durable.runs().close(shortGraceMs))).toEqual({ status: "stopped" });
    expect(order).toEqual(["stopped", "shut down with 0 leases"]);
    expect(await outline(durable.database, id)).toEqual(before);
    expect(await statusOf(durable.database, id)).toBe("PENDING");

    await durable.launch();
    durable.runs().ready();
    await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
    expect(execute).toHaveBeenCalledOnce();
  },
);

durableTest(
  "runs whose calls end just before a close end in its grace, however many there are",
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
      expect(await statusOf(durable.database, id)).toBe("SUCCESS");
    }
    expect(waiting).toHaveLength(10);
    await durable.launch();
    durable.runs().ready();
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

durableTest("a close waits until the result of a call that it cuts off is stored", async ({ durable }) => {
  onTestFinished(retryingSoon());
  const { database } = durable;
  const { tool, waiting } = deafTool();
  const id = await runCalling(durable, await hostedDatabase(), scripted({ desk: [tool] }), "desk/first");
  await expect.poll(() => waiting, patience).toHaveLength(1);
  const before = await outline(database, id);
  const { isRefused, accept } = await refuseStep(database, 4);
  onTestFinished(accept);
  waiting[0]?.resolve(undefined);
  await expect.poll(isRefused, patience).toEqual({ is_called: true });
  const shutDown = shutDowns();
  const { closed } = await cutOff(durable.runs());
  expect(shutDown).not.toHaveBeenCalled();
  await accept();
  expect(await closed).toEqual({ status: "stopped" });
  const after = [...before, "4 5:5:0/0:result"];
  expect(await outline(database, id)).toEqual(after);
  expect(await statusOf(database, id)).toBe("PENDING");

  await durable.launch();
  durable.runs().ready();
  await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
  expect(await outline(database, id)).toEqual(after);
});

durableTest(
  "tools that go on after a close keep their connections and the close, and neither answers nor runs are taken up",
  async ({ durable }) => {
    const { database } = durable;
    const stored = await hostedDatabase();
    const prompt = deafTool("desk/prompt");
    const deaf = deafTool("desk/deaf");
    const world = scripted({ desk: [prompt.tool, deaf.tool] });
    const ids = [
      await runCalling(durable, stored, world, "desk/prompt"),
      await runCalling(durable, stored, world, "desk/deaf"),
    ];
    const begun = () => [prompt, deaf].map(({ waiting }) => waiting.length);
    await expect.poll(begun, patience).toEqual([1, 1]);
    const outlines = () => Promise.all(ids.map(id => outline(database, id)));
    const steps = ["0 5", "1 5:5:0:open", "2 5:5:0:enter", "3 5:5:0/0:call"];
    expect(await outlines()).toEqual([steps, steps]);

    const shutDown = shutDowns();
    const { closed } = await cutOff(durable.runs());
    expect([prompt.aborted, deaf.aborted]).toEqual([["desk/prompt"], ["desk/deaf"]]);
    expect(world.leases).toEqual({ acquired: 4, released: 2 });
    prompt.waiting[0]?.resolve(undefined);
    await expect.poll(() => world.leases, patience).toEqual({ acquired: 4, released: 3 });
    // By then all that waited for no more than this tool has gone on.
    await new Promise(setImmediate);
    expect(shutDown).not.toHaveBeenCalled();
    deaf.waiting[0]?.resolve(undefined);
    expect(await closed).toEqual({ status: "stopped" });
    expect(await Promise.all(ids.map(id => statusOf(database, id)))).toEqual(["PENDING", "PENDING"]);

    await durable.launch();
    durable.runs().ready();
    for (const id of ids) {
      await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
    }
    expect(begun()).toEqual([1, 1]);
    expect(world.leases).toEqual({ acquired: 4, released: 4 });
    expect(await outlines()).toEqual([steps, steps]);
  },
);
