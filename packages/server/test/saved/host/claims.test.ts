import { expect, it, vi } from "vitest";

import { claimLeases } from "../../../dist/store/leases/acquisition.js";
import { postgresOccupancyStore } from "../../../dist/store/occupancy/store.js";
import { decisions } from "../../support/durable/decisions.js";
import { carryingOut, queued, runningWorkspace } from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const expire = "UPDATE quasit_lease_acquisitions SET expires_at = 1";

withPostgres("a run with the claims of its poll", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each([
    { until: "it ends", isExpired: false },
    { until: "one of them expires", isExpired: true },
  ])("changes what the server stores until $until", async ({ isExpired }) => {
    const workspace = await runningWorkspace(url(), opening);
    const { pool, requesting, server, setAutomation, taskOf, automationId } = workspace;
    const producer = { kind: "poll", taskId: taskOf("letters"), everyMs: 60_000 };
    await setAutomation({ taskId: taskOf("errand"), producer, enabled: false });
    const claim = () =>
      requesting.transact(({ db }) => claimLeases(db, { keys: ["letter"], ttlSeconds: 600, limit: 1 }));
    const claims = await claim();
    const runId = await queued(workspace, { kind: "poll", origin: "request", automationId, items: [{}], claims });
    // As the poll leaves it, which hands the automation over to its run.
    await requesting.transact(({ db }) => postgresOccupancyStore(db).open(automationId, { kind: "run", id: runId }, 1));
    const others: unknown[] = [];
    server.present.onSend = async () => {
      others.push(await claim());
      await (isExpired && pool.query(expire));
    };
    const { output } = await carryingOut(workspace);
    const kept = expect(output(runId));
    await (isExpired
      ? kept.rejects.toMatchObject({ message: "lease_lost" })
      : kept.resolves.toMatchObject({ kept: { value: { n: 1 } } }));
    expect(others).toEqual([[]]);
  });
});
