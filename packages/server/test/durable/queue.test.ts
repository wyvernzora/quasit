import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect } from "vitest";

import { greeting } from "../support/durable/greeting.ts";
import { durableTest } from "../support/durable/test.ts";
import { testQueue } from "../support/durable/worker.ts";

durableTest("queued workflows start well within the SDK's default second", async ({ durable }) => {
  const queued = async (name: string) => {
    const handle = await DBOS.startWorkflow(greeting, { queueName: testQueue })(name);
    return handle.getResult({ pollingIntervalMs: 20 });
  };
  // The SDK looks for new queues once a second, so only the first workflow waits for that.
  expect(await queued(durable.database)).toBe(`hello ${durable.database}`);
  const started = performance.now();
  for (const name of ["a", "b", "c", "d", "e"]) {
    expect(await queued(name)).toBe(`hello ${name}`);
  }
  expect(performance.now() - started).toBeLessThan(2_500);
});
