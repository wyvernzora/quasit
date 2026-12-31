import { expect, onTestFinished, vi } from "vitest";

import { readSchedule } from "../../../dist/durable/patient-read.js";
import { asAdmin } from "../../support/store/admin.ts";
import { saveSteps, stepsOf } from "../../support/durable/crafted.ts";
import { marking, outputOf } from "../../support/durable/evaluated.ts";
import { interruptions, storedSteps } from "../../support/durable/recorded.ts";
import { durableTest } from "../../support/durable/test.ts";
import { logged } from "../../support/durable/traces.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";

import { closedUnbegun, countLoads, nothing } from "./attempted.ts";

async function relaunch(durable: DurableWorker) {
  await durable.launch();
  durable.runs().ready();
}

const mark = { reason: "timeout", position: 7, path: "0/3", count: 4 };

const insertMark = (database: string, id: string) =>
  asAdmin("INSERT INTO quasit_run_interruption VALUES ($1, 5, $2, $3, $4, $5)", database, [
    id,
    ...[mark.reason, mark.position, mark.path, mark.count],
  ]);

durableTest("a run that has its mark ends by that, whatever its saved steps are since", async ({ durable }) => {
  const { database } = durable;
  const unbegun = await closedUnbegun(durable);
  await insertMark(database, unbegun.id);
  const loads = countLoads(unbegun.id);
  await relaunch(durable);
  await expect(durable.runs().result(unbegun.id)).rejects.toThrow("run_interrupted");
  expect({ loads: loads(), ...unbegun.made() }).toEqual(nothing);
  expect(await storedSteps(database, unbegun.id)).toEqual([]);
  expect(await interruptions(database, unbegun.id)).toEqual([mark]);
});

/** Try reads again at once. */
function readImpatiently() {
  const usual = { ...readSchedule };
  Object.assign(readSchedule, { soonMs: [1], slowMs: 5 });
  onTestFinished(() => {
    Object.assign(readSchedule, usual);
  });
}

durableTest("a run whose mark cannot be read waits for it, and is not taken to have none", async ({ durable }) => {
  readImpatiently();
  const { id, made } = await closedUnbegun(durable);
  await insertMark(durable.database, id);
  const loads = countLoads(id);
  let isBroken = true;
  const read = vi.spyOn(marking, "read").mockImplementation(statement => {
    return isBroken ? Promise.reject(Object.assign(new Error("sentinel"), { code: "ECONNRESET" })) : statement();
  });
  onTestFinished(() => {
    read.mockRestore();
  });
  const log = await logged(async () => {
    await relaunch(durable);
    await expect.poll(() => read.mock.calls.length, { timeout: 10_000 }).toBeGreaterThan(4);
    isBroken = false;
    await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
  });
  expect(log).toContain('"msg":"run waiting to read whether it was interrupted","code":"interruption_unavailable"');
  expect(log).not.toContain("sentinel");
  expect({ loads: loads(), ...made() }).toEqual(nothing);
  expect(await interruptions(durable.database, id)).toEqual([mark]);
});

durableTest("a run that saved nothing is evaluated once it is taken up", async ({ durable }) => {
  const { id, made } = await closedUnbegun(durable);
  const loads = countLoads(id);
  await relaunch(durable);
  expect(await outputOf(id, await durable.runs().result(id))).toEqual({ made: true });
  expect({ loads: loads(), ...made() }).toEqual({ loads: 1, begun: 1, calls: 1 });
  expect(await interruptions(durable.database, id)).toEqual([]);
});

/** Give the run the input of another in place of its own. */
const swapInput = (database: string, id: string, other: string) =>
  asAdmin(
    `UPDATE dbos.workflow_input AS run SET inputs = other.inputs FROM dbos.workflow_input AS other
      WHERE run.workflow_uuid = $1 AND other.workflow_uuid = $2`,
    database,
    [id, other],
  );

durableTest.for([
  { what: "nothing", hasSteps: false },
  { what: "a step", hasSteps: true },
])("a run that saved $what ends by an envelope that is not its own", async ({ hasSteps }, { durable }) => {
  const { database } = durable;
  const other = await closedUnbegun(durable);
  await relaunch(durable);
  await durable.runs().result(other.id);
  const { id, made } = await closedUnbegun(durable);
  if (hasSteps) {
    await saveSteps(database, id, { 1: stepsOf({ target: "root", revision: "root", input: {} }).task("0") });
  }
  expect(await swapInput(database, id, other.id)).toMatchObject({ rowCount: 1 });
  const loads = countLoads(id);
  const read = vi.spyOn(marking, "read");
  onTestFinished(() => {
    read.mockRestore();
  });
  await relaunch(durable);
  await expect(durable.runs().result(id)).rejects.toThrow("record_unreadable");
  expect({ loads: loads(), ...made() }).toEqual(nothing);
  expect(read).not.toHaveBeenCalled();
  expect(await interruptions(database, id)).toEqual([]);
});
