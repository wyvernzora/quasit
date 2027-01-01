import { DBOSClient } from "@dbos-inc/dbos-sdk";
import { expect, it, onTestFinished } from "vitest";

import { applicationName, engineEpoch, runQueue, testQueue } from "../../dist/durable/library.js";
import { runWorkflowName } from "../../dist/durable/workflow.js";
import { databaseUrl } from "../support/store/admin.ts";
import { randomName } from "../support/store/database.js";
import { durableProcess } from "../support/durable/child.ts";
import { hold, release, storedRun } from "../support/durable/recorded.ts";

it("a launch with a lower concurrency keeps to it from the first run it takes", async () => {
  const database = randomName("quasit_test");
  const ids = ["a", "b", "c", "d", "e"];
  const higher = durableProcess();
  await higher.ask("open", database, { concurrency: ids.length });
  for (const id of ids) {
    await hold(database, id);
    await higher.ask("start", id);
  }
  for (const id of ids) {
    await expect.poll(() => storedRun(database, id), { timeout: 10_000 }).toMatchObject({ status: "PENDING" });
  }
  await higher.ask("closeRuns", "0");
  const lower = durableProcess();
  await lower.ask("reopen", database, { concurrency: 1 });
  await lower.ask("ready");
  await expect.poll(() => lower.ask("begun"), { timeout: 10_000 }).not.toEqual([]);
  // Time for many polls of the queue, in which a second run could begin.
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(await lower.ask("begun")).toHaveLength(1);
  for (const id of ids) {
    await release(database, id);
  }
  for (const id of ids) {
    expect(await lower.ask("result", id)).toBe(`${id} 1 2`);
  }
});

it("a launch takes no run of a queue that only an earlier one was given", async () => {
  const database = randomName("quasit_test");
  const earlier = durableProcess();
  await earlier.ask("open", database, { queues: [runQueue, testQueue] });
  await earlier.ask("closeRuns", "0");
  const client = await DBOSClient.create({ systemDatabaseUrl: databaseUrl(database), applicationName });
  onTestFinished(() => client.destroy());
  for (const [workflowID, queueName] of [
    ["test", testQueue],
    ["live", runQueue],
  ] as const) {
    await client.enqueue({ workflowName: runWorkflowName, workflowID, queueName, appVersion: engineEpoch }, workflowID);
  }
  const later = durableProcess();
  await later.ask("reopen", database);
  await later.ask("ready");
  expect(await later.ask("result", "live")).toBe("live 1 2");
  // Time for many polls of a queue, in which the other run could be taken.
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(await storedRun(database, "test")).toMatchObject({ status: "ENQUEUED" });
});
