import { expect, it, vi } from "vitest";

import { postgresOccupancyStore } from "../../../dist/store/occupancy/store.js";
import { databaseNow } from "../../../dist/store/saved/operations/live.js";
import { decisions } from "../../support/durable/decisions.js";
import { killPoints, waiting } from "../../support/saved/occupying.js";
import { launched, type RunningWorkspace } from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

/** What keeps the next run out even where overlap is allowed. Each answers an instant of it, once the run has ended. */
const episodes = {
  async "was queued again after a kill"(workspace: RunningWorkspace, runId: string) {
    await killPoints["after it is entered"](workspace, runId);
    const { output, runs } = await launched(workspace);
    const dueAt = await databaseNow(workspace.pool);
    runs.ready();
    await output(runId);
    return dueAt;
  },
};

withPostgres("a workflow whose runs may overlap", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each([{ episode: "was queued again after a kill", phase: "queued", generation: 1 }] as const)(
    "was not free for what was due while its run $episode",
    async ({ episode, ...segment }) => {
      const { workspace, runId } = await waiting(url(), opening);
      const { pool, workflowId } = workspace;
      const dueAt = await episodes[episode](workspace, runId);
      const check = { overlap: true, now: await databaseNow(pool), dueAt };
      expect(await postgresOccupancyStore(pool).blocker(workflowId, check)).toMatchObject({ id: runId, ...segment });
    },
  );
});
