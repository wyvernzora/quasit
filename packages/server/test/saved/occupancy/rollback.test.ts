import { expect, it, vi } from "vitest";

import { decisions } from "../../support/durable/decisions.js";
import { another, isFree, killPoints, segmentsOf, startOfAutomation, waiting } from "../../support/saved/occupying.js";
import { carryingOut, launched, queued, type RunningWorkspace } from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const upgraded = "engine-of-an-upgrade";

/** Launch a server of another epoch, which comes to nothing. */
async function upgrade(workspace: RunningWorkspace) {
  const { runs } = await launched(workspace, {}, { epoch: upgraded });
  await runs.close(0);
}

withPostgres("a run whose server comes back after one of another epoch", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each([
    { launch: "another launch", hold: false },
    { launch: "a launch that held the runs", hold: true },
  ])("has its automation, and is carried out once, also after $launch", async ({ hold }) => {
    const { workspace, runId } = await waiting(url(), opening);
    await upgrade(workspace);
    const back = await launched(workspace, {}, { hold });
    expect(await another(workspace)).toBe("busy");
    await back.runs.close(0);
    const { output } = await carryingOut(workspace);
    await expect(output(runId)).resolves.toMatchObject({ sent: {} });
    await isFree(workspace);
    const ran = await segmentsOf(workspace, runId);
    expect(ran.map(({ phase, generation }) => `${phase} ${String(generation)}`)).toEqual([
      ...["queued 0", "queued 1", "running 1"],
    ]);
    expect(workspace.server.calls).toHaveLength(1);
  });

  it("ends by the steps that it had saved, and leaves its automation then", async () => {
    const { workspace, runId } = await waiting(url(), opening);
    await killPoints["after it has saved a step"](workspace, runId);
    await upgrade(workspace);
    const { output, runs } = await launched(workspace);
    expect(await another(workspace)).toBe("busy");
    runs.ready();
    await expect(output(runId)).rejects.toThrow("run_interrupted");
    await isFree(workspace);
  });

  it("has its automation in place of a run of the other epoch that waits", async () => {
    const { workspace, runId } = await waiting(url(), opening);
    await upgrade(workspace);
    Object.assign(workspace.requesting, { epoch: upgraded });
    const other = await queued(workspace, startOfAutomation(workspace));
    await launched(workspace);
    expect(await another(workspace)).toBe("busy");
    expect((await segmentsOf(workspace, runId)).at(-1)).toMatchObject({ phase: "queued", generation: 1, endAt: null });
    expect((await segmentsOf(workspace, other)).at(-1)?.endAt).not.toBeNull();
  });
});
