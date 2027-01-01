import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, onTestFinished, vi } from "vitest";

import { digestOf } from "../../../dist/durable/admission/catalog.js";
import { sealedInputReader } from "../../../dist/durable/history/input.js";
import { openSealedReads } from "../../../dist/durable/history/read-pool.js";
import { admissions, proven } from "../../support/durable/admitted.ts";
import { executed, hold, release, storedRun, storedSteps } from "../../support/durable/recorded.ts";
import { durableTest } from "../../support/durable/test.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { madeUpSelectors } from "../../support/saved/made-up-selectors.js";
import { sealSelectors } from "../../support/saved/sealed-selectors.ts";
import { asAdmin, databaseUrl, randomName } from "../../support/store/database.js";

const patience = { timeout: 15_000 };

/** Admit a run with these selectors and start it. */
async function start({ runs }: DurableWorker, id: string) {
  const sealed = await sealSelectors(id, madeUpSelectors);
  const digest = digestOf(sealed);
  admissions.set(id, { digest, selectors: madeUpSelectors });
  await runs().start({ id, input: sealed, timeoutMs: 60_000, attributes: {} });
  return { sealed, digest };
}

durableTest(
  "what a run was given is proven before its body, without a step, also when taken up again",
  async ({ durable }) => {
    const { database, runs } = durable;
    const id = randomName("run");
    const read = [vi.spyOn(DBOS, "listWorkflows"), vi.spyOn(DBOS, "getWorkflowStatus")];
    onTestFinished(() => {
      read.forEach(spy => {
        spy.mockRestore();
      });
    });
    runs().ready();
    await hold(database, id);
    const { sealed, digest } = await start(durable, id);
    await expect.poll(() => executed(database, id), patience).toEqual(["first"]);
    await durable.runs().close(15_000);
    await durable.launch();
    durable.runs().ready();
    await expect.poll(() => proven.filter(run => run.id === id).length, patience).toBe(2);
    await release(database, id);
    await durable.runs().result(id);
    expect(await executed(database, id)).toEqual(["first", "second"]);
    expect(proven.filter(run => run.id === id)).toEqual([
      { id, digest },
      { id, digest },
    ]);
    expect(await storedSteps(database, id)).toEqual([
      [0, "first"],
      [1, "second"],
    ]);
    read.forEach(spy => {
      expect(spy).not.toHaveBeenCalled();
    });

    const reads = await openSealedReads({ url: databaseUrl(database) });
    onTestFinished(() => reads.close());
    const epoch = String((await storedRun(database, id))?.application_version);
    const inspect = sealedInputReader(reads, { maxConcurrent: 1, timeoutMs: 20_000 });
    expect(await inspect({ id, epoch, digest })).toEqual({ sealed });
  },
);

durableTest("a run that is given what an earlier one of its ID left behind has no effect", async ({ durable }) => {
  const { database, runs } = durable;
  const id = randomName("run");
  runs().ready();
  const first = await start(durable, id);
  await runs().result(id);
  const tables = ["workflow_status", "operation_outputs", "workflow_output"];
  for (const table of tables) {
    await asAdmin(`DELETE FROM dbos.${table} WHERE workflow_uuid = $1`, database, [id]);
  }
  await asAdmin("DELETE FROM executed WHERE run = $1", database, [id]);
  proven.length = 0;
  const second = await start(durable, id);
  expect(second.digest).not.toBe(first.digest);
  await expect(runs().result(id)).rejects.toThrow();
  expect(await storedRun(database, id)).toMatchObject({ status: "ERROR" });
  expect(proven).toEqual([]);
  expect(await executed(database, id)).toEqual([]);
  expect(await storedSteps(database, id)).toEqual([]);
});
