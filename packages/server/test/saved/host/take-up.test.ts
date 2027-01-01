import { setTimeout } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import { durableProcess } from "../../support/durable/child.js";
import type { Queryable } from "../../../dist/store/queryable.js";
import { decisions } from "../../support/durable/decisions.js";
import { completed } from "../../support/durable/saves.js";
import {
  carryingOut,
  changingIds,
  queued,
  runningWorkspace,
  type RunningWorkspace,
  startOf,
} from "../../support/saved/run-host.js";
import { id } from "../../support/saved/saving.js";
import { epoch, storeId } from "../../support/saved/starting.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const patience = { timeout: 20_000, interval: 20 };

/** A process with runs of this installation, which it takes off the queues at once. */
async function otherProcess({ requesting, url }: RunningWorkspace) {
  const other = durableProcess();
  const tools = Object.fromEntries(requesting.tools.map(one => [one.id, one.tool.contract.name]));
  await other.ask("savedHost", "", { url, epoch, tools });
  return other;
}

/** Edit one case in the draft, and lose the other and all that the runs were carried out with. */
async function changeStored({ caseOf, pool, save }: RunningWorkspace) {
  const sending = caseOf("sending");
  const edit = { op: "editCase", caseId: sending.caseId, inputText: '{"another":true}', fixtures: [] };
  completed(await save({ versions: [sending], edits: [edit] }));
  await pool.query("UPDATE quasit_case_version SET authored = '' WHERE id = $1", [caseOf("losing").versionId]);
  await pool.query("DELETE FROM quasit_task_outcome; DELETE FROM quasit_run_admission");
}

/** Keeps the run `holding` at the read of its admission until `release`, and each of `others` from beginning before that. */
function heldAt(pool: Queryable, holding: string, others: readonly string[]) {
  const held = Promise.withResolvers<undefined>();
  const released = Promise.withResolvers<undefined>();
  const query: Queryable["query"] = async (text, values = []) => {
    if (text.includes("quasit_run_admission") && values.includes(holding)) {
      held.resolve(undefined);
      await released.promise;
    }
    await (values.some(value => others.includes(String(value))) && held.promise);
    return pool.query(text, values);
  };
  return {
    db: { query },
    release: () => {
      released.resolve(undefined);
    },
  };
}

withPostgres("a run of saved tasks that another process had begun", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("ends as its saved steps say, whatever else of it can be read", async () => {
    const workspace = await runningWorkspace(url(), opening);
    const { caseOf, mailId, pool, server, taskOf } = workspace;
    const live = [
      { kind: "builtin", id: storeId },
      { kind: "builtin", id: changingIds["kv/set"] },
      { kind: "connection", id: id(mailId), tool: "send" },
    ] as const;
    const testOf = (name: string) =>
      provenTest(workspace, {
        root: taskOf("errand"),
        may: { live, modelGrants: [] },
        given: { caseId: caseOf(name).caseId },
      });
    const ended = await queued(workspace, startOf(workspace, "single"));
    const inCall = await queued(workspace, startOf(workspace));
    const inTest = await queued(workspace, await testOf("sending"));
    const other = await otherProcess(workspace);
    // Its library never hears that the end of the root was stored.
    await other.ask("cut", ended, { after: 3 });
    server.present.onSend = () => new Promise(() => undefined);
    await other.ask("ready");
    await vi.waitFor(async () => {
      expect(server.calls).toHaveLength(2);
      expect(await other.ask("reached", ended)).toBe("3 5:5:0:close");
    }, patience);
    await other.kill();

    const marked = await queued(workspace, await testOf("losing"));
    await pool.query("INSERT INTO quasit_run_interruption VALUES ($1, 1, 'unanswered_call', 1, '0', 1)", [marked]);
    const reading = await queued(workspace, startOf(workspace, "single"));
    await changeStored(workspace);
    const asked = server.asked();
    const { db, release } = heldAt(pool, reading, [ended, inCall]);
    const { log, output, runs } = await carryingOut(workspace, { db });
    const beside = Promise.allSettled([output(ended), runs.result(inCall)]);
    await expect(Promise.race([beside, setTimeout(20_000, "held up", { ref: false })])).resolves.toMatchObject([
      { value: { done: true } },
      { reason: { message: "run_interrupted" } },
    ]);
    release();
    await expect(runs.result(reading)).rejects.toMatchObject({ message: "run_damaged" });
    for (const runId of [inCall, inTest, marked]) {
      await expect(runs.result(runId)).rejects.toMatchObject({ message: "run_interrupted" });
      expect(log).toContainEqual(expect.objectContaining({ runId, reason: "unanswered_call" }));
    }
    expect(server.asked()).toBe(asked);
  });
});
