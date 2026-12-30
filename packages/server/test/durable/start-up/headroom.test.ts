import { expect, it } from "vitest";

import { engineEpoch } from "../../../dist/durable/library.js";
import { asAdmin, randomName } from "../../support/store/database.js";
import { durableProcess } from "../../support/durable/child.ts";
import { storedRun } from "../../support/durable/recorded.ts";

it("a launch that could spend the last attempt of a run holds and names it, and one attempt earlier does not", async () => {
  const database = randomName("quasit_test");
  const first = durableProcess();
  await first.ask("open", database);
  const unfinished = [
    { id: "pending", status: "PENDING", attempts: 100, epoch: engineEpoch },
    { id: "queued", status: "ENQUEUED", attempts: 100, epoch: engineEpoch },
    { id: "earlier", status: "PENDING", attempts: 99, epoch: engineEpoch },
    { id: "other", status: "PENDING", attempts: 100, epoch: "old" },
  ];
  for (const { id } of unfinished) {
    await first.ask("start", id);
    await expect.poll(() => storedRun(database, id), { timeout: 10_000 }).toMatchObject({ status: "PENDING" });
  }
  await first.ask("closeRuns", "0");
  // The library is told its cap once, as it loads, so it is the count that is brought up to it.
  const set =
    "UPDATE dbos.workflow_status SET status = $2, recovery_attempts = $3, application_version = $4 WHERE workflow_uuid = $1";
  for (const { id, status, attempts, epoch } of unfinished) {
    await asAdmin(set, database, [id, status, attempts, epoch]);
  }
  const held = durableProcess();
  await held.ask("reopen", database);
  expect(await held.ask("state")).toEqual({ status: "held", reason: "no_headroom", runs: ["pending", "queued"] });
  await expect(held.ask("start", "late")).rejects.toThrow(
    "The durable runs are held: a launch could spend the last attempt of a run (pending, queued)",
  );
  await held.ask("cancel", "pending");
  await held.ask("cancel", "queued");
  await held.ask("closeRuns", "0");
  const next = durableProcess();
  await next.ask("reopen", database);
  expect(await next.ask("state")).toEqual({ status: "running" });
  await next.ask("ready");
  expect(await next.ask("result", "earlier")).toBe("earlier 1 2");
  expect(await next.ask("list", "", { id: "earlier" })).toMatchObject([{ attempts: 100 }]);
});
