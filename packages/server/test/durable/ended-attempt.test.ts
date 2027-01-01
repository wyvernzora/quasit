import { setTimeout as sleep } from "node:timers/promises";

import { expect, it } from "vitest";

import { journalProtocol } from "@quasit/core";

import { randomName } from "../support/store/database.js";
import { durableProcess } from "../support/durable/child.ts";
import { longGraceMs } from "../support/durable/closing.ts";
import { envelopeOf } from "../support/durable/evaluated.ts";
import { executed, hold, release, storedRun, storedSteps } from "../support/durable/recorded.ts";

const patience = { timeout: 10_000 };
const input = { text: "a" };
const ended = "The attempt at the run that this journal is of has ended";

/** What core would record of a call of `inner`, the first of its task. */
const call = {
  protocol: journalProtocol,
  path: "0/0",
  subject: { alias: "inner", target: "inner", leaf: true, input },
};
const open = { position: 2, step: { ...call, kind: "open" }, body: { name: "inner", driver: "host", input } };
const result = {
  position: 3,
  step: { ...call, kind: "result" },
  body: { status: "succeeded", output: { from: "the journal" }, chargedBytes: 22 },
};

/** A process with a run, named `one`, of the task, once `held` are. */
async function serverRunning(database: string, task: string, held: string[] = []) {
  const server = durableProcess();
  await server.ask("open", database);
  await server.ask("ready");
  for (const name of held) {
    await hold(database, name);
  }
  await server.ask("start", "one", { input: await envelopeOf("one", task, input) });
  return server;
}

it.each([
  ["succeeded", "nested", "SUCCESS"],
  ["failed", "failing", "ERROR"],
])("a record after the evaluation %s is refused and stores nothing", async (_, task, status) => {
  const database = randomName("quasit_test");
  const server = await serverRunning(database, task);
  await expect.poll(() => storedRun(database, "one"), patience).toMatchObject({ status });
  const saved = await storedSteps(database, "one");
  await expect(server.ask("record", "", open)).rejects.toThrow(ended);
  expect(await storedSteps(database, "one")).toEqual(saved);
});

it("a record from an attempt that the library stopped is refused, also while a tool of it still runs", async () => {
  const database = randomName("quasit_test");
  const server = await serverRunning(database, "impatient", ["one", "one deaf"]);
  await expect.poll(() => executed(database, "one"), patience).toEqual(["deaf"]);
  const saved = await storedSteps(database, "one");
  await server.ask("cancel", "one");
  // The task makes its next call, by which the library stops the run.
  await release(database, "one");
  const recorded = () => server.ask("record", "", open).then(() => "recorded", String);
  await expect.poll(recorded, patience).toContain(ended);
  expect(await server.ask("events")).toEqual([]);
  expect(await storedSteps(database, "one")).toEqual(saved);
  await release(database, "one deaf");
  await expect.poll(() => server.ask("events"), patience).toHaveLength(2);
  expect(await storedRun(database, "one")).toMatchObject({ status: "CANCELLED" });
});

it("a result recorded before the cutoff of a close is stored, and none after it, while the run has not stopped", async () => {
  const database = randomName("quasit_test");
  const server = await serverRunning(database, "waiting", ["one"]);
  await expect.poll(() => storedSteps(database, "one"), patience).toHaveLength(3);
  const closed = server.ask("closeRuns", String(longGraceMs));
  await expect(server.ask("record", "", open)).resolves.toBeUndefined();
  await expect(server.ask("record", "", result)).resolves.toBeUndefined();
  const saved = await storedSteps(database, "one");
  expect(saved).toHaveLength(5);
  void server.ask("closeRuns", "2000");
  // The cutoff comes after half of that. The server has set its timer before it answers this.
  await server.ask("events");
  await sleep(1_100);
  await expect(server.ask("record", "", open)).rejects.toThrow(ended);
  expect(await server.ask("events")).toEqual([]);
  await release(database, "one");
  expect(await closed).toEqual({ status: "stopped" });
  expect(await server.ask("events")).toEqual(["disposed waiting"]);
  expect(await storedSteps(database, "one")).toEqual(saved);
  await server.kill();

  const next = durableProcess();
  await next.ask("reopen", database);
  await next.ask("ready");
  await expect(next.ask("result", "one")).rejects.toThrow("run_interrupted");
  expect(await storedSteps(database, "one")).toEqual(saved);
  expect(await executed(database, "one")).toEqual([]);
});
