import { expect, it } from "vitest";

import type { HostTool } from "@quasit/core";

import { outputOf } from "../../support/durable/evaluated.ts";
import { toolOf } from "../../support/durable/graph.ts";
import {
  admitted,
  calls,
  deskOf,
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
import { scripted } from "../../support/durable/scripted.ts";
import { startHere } from "../../support/durable/started-here.ts";
import { durableTest } from "../../support/durable/test.ts";
import { repository } from "../../support/ref-workspace.js";

/** Tells what its one call ended with, also a call that a close would have ended. */
const files = scriptOf(
  "jobs/root",
  `return { first: await tools.first({}).then(() => "answered", () => "refused") };`,
  { first: "desk/first" },
);
const answered = { first: "answered" };

/** Long enough for all that can stop to stop. */
const graceMs = "1000";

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
  await server.ask("closeRuns", graceMs);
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
  await server.ask("closeRuns", graceMs);
  expect(await statusOf(database, run.id)).toBe("PENDING");
  expect(await server.ask("events")).toEqual([]);
  expect(server.output()).not.toContain('"level":"error"');
  await server.kill();
  await unlock();
  const next = await hostedProcess(database, { connections });
  await expect(hostedOutput(next, run.id)).resolves.toEqual(answered);
});

/** A tool whose calls end when the test says, whatever their signal does, and the calls that heard theirs abort. */
function deafTool() {
  const waiting: PromiseWithResolvers<undefined>[] = [];
  const aborted: string[] = [];
  const execute: HostTool["execute"] = async (_, signal) => {
    signal.addEventListener("abort", () => {
      aborted.push("desk/first");
    });
    const gate = Promise.withResolvers<undefined>();
    waiting.push(gate);
    await gate.promise;
    return { from: "desk/first" };
  };
  return { tool: toolOf("desk/first", { execute }), waiting, aborted };
}

durableTest(
  "a tool that goes on after a close keeps its connection, and its answer is not recorded",
  async ({ durable }) => {
    const stored = await hostedDatabase();
    const { tool, waiting, aborted } = deafTool();
    const world = scripted({ desk: [tool] });
    const { connections, leases } = world;
    const run = await admitted(stored, await repository(files), { identity: connections.identity });
    await startHere(durable, run, { revisions: stored.revisions, connections });
    await expect.poll(() => waiting, patience).toHaveLength(1);
    const before = ["0 1", "1 1:1:0:open", "2 1:1:0/0:open"];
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
    await expect.poll(() => waiting, patience).toHaveLength(2);
    waiting[1]?.resolve(undefined);
    const output = durable
      .runs()
      .result(run.id)
      .then(result => outputOf(run.id, result));
    await expect(output).resolves.toEqual(answered);
    expect(leases).toEqual({ acquired: 3, released: 3 });
  },
);
