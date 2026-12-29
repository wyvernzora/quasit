import { expect, it } from "vitest";

import { asAdmin, randomName } from "../../../store-postgres/test/database.js";
import { durableProcess } from "../support/durable/child.ts";
import { hold, storedRun } from "../support/durable/recorded.ts";

const patience = { timeout: 10_000 };

it("runs of one epoch wait out a process of another and are completed by the next of their own", async () => {
  const database = randomName("quasit_test");
  const old = durableProcess();
  await old.ask("open", database, { epoch: "old", concurrency: 1 });
  await old.ask("start", "pending");
  await expect.poll(() => storedRun(database, "pending"), patience).toMatchObject({ status: "PENDING" });
  await old.ask("start", "queued");
  await old.ask("closeRuns", "0");

  const newer = durableProcess();
  await newer.ask("reopen", database, { epoch: "new", concurrency: 1 });
  await newer.ask("ready");
  await newer.ask("start", "newer");
  // The queue is in order of age, so the older runs would have been taken first, and one held the only place.
  await expect.poll(() => storedRun(database, "newer"), patience).toMatchObject({ status: "SUCCESS" });
  expect(await newer.ask("begun")).toEqual(["newer"]);
  await hold(database, "own");
  await newer.ask("start", "own");
  const others = [
    { id: "pending", epoch: "old", status: "PENDING", attempts: 1, attributes: {} },
    { id: "queued", epoch: "old", status: "ENQUEUED", attempts: 0, attributes: {} },
  ];
  expect(await newer.ask("listOtherEpochs")).toEqual(others);
  await newer.ask("closeRuns", "0");

  const again = durableProcess();
  await again.ask("reopen", database, { epoch: "old", concurrency: 2 });
  await again.ask("ready");
  expect(await again.ask("result", "pending")).toBe("pending 1 2");
  expect(await again.ask("result", "queued")).toBe("queued 1 2");
  expect(await again.ask("listOtherEpochs")).toMatchObject([{ id: "own", epoch: "new" }]);
  // The library still takes the newer epoch for the latest, which decides neither what runs nor who sets up the queue.
  expect(await again.ask("latestEpoch")).toBe("new");
  const queues = await asAdmin("SELECT worker_concurrency FROM dbos.queues", database);
  expect(queues.rows).toEqual([{ worker_concurrency: 2 }]);
});
