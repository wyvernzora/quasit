import { expect, it, vi } from "vitest";

import { decisions } from "../../support/durable/decisions.js";
import {
  another,
  askToStop,
  isFree,
  keepingConnections,
  libraryRow,
  segmentsOf,
  startOfWorkflow,
  waiting,
} from "../../support/saved/occupying.js";
import { carryingOut, launched, queued, type RunningWorkspace } from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

interface Ending {
  readonly what: string;
  /** Done once the run is queued, and what the call of its tool does. */
  readonly before?: (workspace: RunningWorkspace, runId: string) => Promise<unknown>;
  readonly onSend?: () => Promise<never>;
  readonly message: string;
}

const digest = "UPDATE quasit_run_admission SET digest = repeat('0', 64) WHERE run_id = $1";
const ofAnother = "UPDATE dbos.workflow_status SET application_version = 'another' WHERE workflow_uuid = $1";
const endings: readonly Ending[] = [
  { what: "fails", onSend: () => Promise.reject(new Error("No letters")), message: "tool" },
  { what: "is refused", before: ({ pool }, runId) => pool.query(digest, [runId]), message: "run_damaged" },
  { what: "is cancelled before it begins", before: askToStop, message: "cancelled" },
];

withPostgres("a workflow whose runs may not overlap", (url, databaseName) => {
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
    const [next] = await segmentsOf(workspace, await queued(workspace, startOfWorkflow(workspace)));
    expect(next?.startAt).toBeGreaterThanOrEqual(ran?.endAt ?? Infinity);
  });

  it.each(endings)("is free once its run $what", async ({ before, onSend, message }) => {
    const { workspace, runId } = await waiting(url(), opening);
    Object.assign(workspace.server.present, onSend && { onSend });
    await before?.(workspace, runId);
    const { runs } = await launched(workspace);
    const ended = expect(runs.result(runId)).rejects.toThrow(message);
    if (message === "cancelled") {
      // Nothing of it has begun, so that no end of an attempt tells of this.
      await ended;
      await isFree(workspace);
    }
    runs.ready();
    await ended;
    await isFree(workspace);
  });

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
    workspace.server.present.onSend = async () => {
      await askToStop(workspace, runId);
      await new Promise(() => undefined);
    };
    const carrying = await launched(workspace);
    const letGo = keepingConnections(carrying);
    carrying.runs.ready();
    await expect(carrying.runs.result(runId)).rejects.toThrow("cancelled");
    // Long enough for a pass that would find it.
    await new Promise(resolve => setTimeout(resolve, 1_500));
    expect(await another(workspace)).toBe("busy");
    letGo(undefined);
    await isFree(workspace);
  });
});
