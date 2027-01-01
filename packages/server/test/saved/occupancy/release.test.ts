import { expect, it, vi } from "vitest";

import { decisions } from "../../support/durable/decisions.js";
import {
  another,
  askToStop,
  endOf,
  isFree,
  keepingConnections,
  segmentsOf,
  startOfWorkflow,
} from "../../support/saved/occupying.js";
import {
  carryingOut,
  launched,
  queued,
  runningWorkspace,
  type RunningWorkspace,
} from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

interface Ending {
  readonly what: string;
  /** Done once the run is queued, and what the call of its tool does. */
  readonly before?: (workspace: RunningWorkspace, runId: string) => Promise<unknown>;
  readonly onSend?: () => Promise<unknown>;
  readonly message: string;
}

const digest = "UPDATE quasit_run_admission SET digest = repeat('0', 64) WHERE run_id = $1";
const endings: readonly Ending[] = [
  { what: "fails", onSend: () => Promise.reject(new Error("No letters")), message: "tool" },
  { what: "is refused", before: ({ pool }, runId) => pool.query(digest, [runId]), message: "run_damaged" },
  { what: "is cancelled before it begins", before: askToStop, message: "cancelled" },
];

withPostgres("a workflow whose runs may not overlap", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** An installation whose workflow sends a letter, with a run of it that waits. */
  async function waiting() {
    const workspace = await runningWorkspace(url(), opening);
    await workspace.setWorkflow({ taskId: workspace.taskOf("errand") });
    return { workspace, runId: await queued(workspace, startOfWorkflow(workspace)) };
  }

  it("has no other run from when one is queued until it has ended", async () => {
    const { workspace, runId } = await waiting();
    const states = [await another(workspace)];
    workspace.server.present.onSend = async () => {
      states.push(await another(workspace));
    };
    const { output } = await carryingOut(workspace);
    await output(runId);
    await isFree(workspace);
    expect(states.slice(0, 2)).toEqual(["busy", "busy"]);

    const [waited, ran, ...others] = await segmentsOf(workspace, runId);
    expect(others).toEqual([]);
    expect([waited, ran]).toMatchObject([{ phase: "queued" }, { phase: "running", startAt: waited?.endAt }]);
    expect(ran?.endAt).toBeGreaterThanOrEqual(await endOf(workspace, runId));
    const { rows } = await workspace.pool.query(
      "SELECT min(start_at) AS at FROM quasit_workflow_occupancy WHERE execution_id <> $1",
      [runId],
    );
    expect((rows as { at: number }[])[0]?.at).toBeGreaterThanOrEqual(ran?.endAt ?? Infinity);
  });

  it.each(endings)("is free once its run $what", async ({ before, onSend, message }) => {
    const { workspace, runId } = await waiting();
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

  it("is free only once the tool of a cancelled run has let go of its connection", async () => {
    const { workspace, runId } = await waiting();
    workspace.server.present.onSend = async () => {
      await askToStop(workspace, runId);
      return new Promise(() => undefined);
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
