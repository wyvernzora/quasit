import { expect, it, vi } from "vitest";

import { decisions } from "../../support/durable/decisions.js";
import {
  another,
  askToStop,
  cancelledWhileSending,
  isFree,
  keptOut,
  libraryRow,
  segmentsOf,
  startOfAutomation,
  waiting,
} from "../../support/saved/occupying.js";
import { carryingOut, launched, queued } from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const digest = "UPDATE quasit_run_admission SET digest = repeat('0', 64) WHERE run_id = $1";
const ofAnother = "UPDATE dbos.workflow_status SET application_version = 'another' WHERE workflow_uuid = $1";

withPostgres("an automation whose runs may not overlap", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("has no other run from when one is queued until it has ended", async () => {
    const { workspace, runId } = await waiting(url(), opening);
    const states = [await another(workspace)];
    workspace.server.present.onSend = async () => {
      states.push((await another(workspace)) ?? "");
    };
    const { output } = await carryingOut(workspace);
    await output(runId);
    await isFree(workspace);
    expect(states.slice(0, 2)).toEqual(["busy", "busy"]);

    const [waited, ran, ...others] = await segmentsOf(workspace, runId);
    expect(others).toEqual([]);
    expect([waited, ran]).toMatchObject([{ phase: "queued" }, { phase: "running", startAt: waited?.endAt }]);
    expect(ran?.endAt).toBeGreaterThanOrEqual((await libraryRow(workspace, runId))?.endedAt ?? NaN);
    const [next] = await segmentsOf(workspace, await queued(workspace, startOfAutomation(workspace)));
    expect(next?.startAt).toBeGreaterThanOrEqual(ran?.endAt ?? Infinity);
  });

  it.each([
    { ending: "fails", message: "tool" },
    { ending: "is refused", message: "run_damaged" },
  ])("is free once its run $ending", async ({ ending, message }) => {
    const { workspace, runId } = await waiting(url(), opening);
    workspace.server.present.onSend = () => Promise.reject(new Error("No letters"));
    await (ending === "is refused" && workspace.pool.query(digest, [runId]));
    const { runs } = await carryingOut(workspace);
    await expect(runs.result(runId)).rejects.toThrow(message);
    await isFree(workspace);
  });

  // Nothing of it has begun, so that no end of an attempt tells of this.
  it.each(["a request", "the library, which tells nobody"])(
    "is free once its run is stopped in the queue by %s",
    async by => {
      const { workspace, runId } = await waiting(url(), opening);
      const { runs } = await launched(workspace);
      await (by === "a request" ? askToStop(workspace, runId) : runs.cancel(runId));
      await expect(runs.result(runId)).rejects.toThrow("cancelled");
      await isFree(workspace);
    },
  );

  it("is free after a launch of another epoch, which leaves the run that waits as it is", async () => {
    const { workspace, runId } = await waiting(url(), opening);
    await workspace.pool.query(ofAnother, [runId]);
    const before = await libraryRow(workspace, runId);
    await launched(workspace);
    expect(await another(workspace)).toBe("admitted");
    expect(await libraryRow(workspace, runId)).toEqual(before);
  });

  it("is free only once the tool of a cancelled run has let go of its connection", async () => {
    const { workspace, runId } = await waiting(url(), opening);
    const { dueAt, letGo } = await cancelledWhileSending(workspace, runId);
    // Long enough for a pass that would find it.
    await new Promise(resolve => setTimeout(resolve, 1_500));
    expect(await another(workspace)).toBe("busy");
    letGo(undefined);
    await isFree(workspace);
    expect(await keptOut(workspace, dueAt)).toBe("draining 0");
  });
});
