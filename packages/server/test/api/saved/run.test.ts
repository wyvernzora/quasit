import { setTimeout } from "node:timers/promises";

import type { GetWorkflowsInput } from "@dbos-inc/dbos-sdk";
import { expect, it, onTestFinished, vi } from "vitest";

import { cancelSavedRun, readSavedRun } from "@quasit/api/internal";

import { askToCancel } from "../../../dist/durable/cancellation/request.js";
import type { ConversationRule } from "../../../dist/durable/history/tree/read.js";
import type { SavedServices } from "../../../src/api/saved/services.js";
import { classifiedWorld } from "../../support/durable/classified.js";
import { type CraftedStep, saveSteps } from "../../support/durable/crafted.js";
import { decisions } from "../../support/durable/decisions.js";
import { at, conversation, payload, telling, unanswered, used } from "../../support/durable/telling.js";
import { treesOf } from "../../support/durable/tree-reading.js";
import { apiOn, apiWorkspace, noRuns, refusalOf } from "../../support/saved/api.js";
import { carryingOut, queued, runningWorkspace, startOf } from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const patience = { timeout: 20_000, interval: 50 };
const missing = { status: 404, code: "not_found" };

withPostgres("one run of saved tasks", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** The run `one` with this status and these steps, and what its readers are told of it. */
  async function saved(status: string, steps: Readonly<Record<number, CraftedStep>>) {
    const world = await classifiedWorld();
    await world.storeAll({ one: { at, status, attributes: { task: "root" }, completedAt: at + 1 } });
    await saveSteps(world.database, "one", steps);
    const { viaOf, appWith } = await apiWorkspace(url(), opening);
    const viaWith = async (others: Partial<SavedServices> = {}, rule?: ConversationRule) => {
      const read = await treesOf(world.database, rule);
      return { via: await viaOf({ runs: { ...noRuns, read }, ...others }) };
    };
    return { ...world, viaWith, appWith };
  }

  it("is told with its calls and its turns, and without a conversation that may not be shown", async () => {
    const { viaWith } = await saved("SUCCESS", telling);
    const told = await readSavedRun("one", await viaWith());
    const asked = { type: "toolCall", id: conversation, name: "look", arguments: {} };
    const messages = [
      { at, message: { role: "user", text: conversation } },
      { at, message: { role: "assistant", stopReason: "toolUse", content: [asked] } },
    ];
    const root = { path: "0", name: "root", status: "succeeded", input: { note: payload } };
    const turn = { kind: "turn", index: 0, attempt: 0, at };
    const nested = { kind: "invocation", path: "0/1", status: "failed", error: "tool", errorText: payload };
    const children = [{ ...turn, messages }, nested];
    expect(told).toMatchObject({
      run: { runId: "one", status: "succeeded", rawStatus: "SUCCESS", createdAt: at, completedAt: at + 1 },
      tree: { usage: used, calls: [{ ...root, output: { note: payload }, children }] },
      incomplete: [],
    });
    const hidden = await readSavedRun("one", await viaWith({}, { atAdmission: true, now: () => false }));
    expect(hidden.tree.calls[0]?.children[0]).toEqual(turn);
    expect(JSON.stringify(hidden)).not.toContain(conversation);
    expect(JSON.stringify(hidden)).toContain(payload);
  });

  it("is told while it goes on, and not once something of it is damaged", async () => {
    // A task can give a tool what its contract refuses.
    const call = { ...unanswered[3], body: { ...unanswered[3].body, input: "no object" } };
    const { viaWith, pool } = await saved("PENDING", { ...unanswered, 3: call });
    const options = await viaWith();
    expect(await readSavedRun("one", options)).toMatchObject({
      ...{ run: { status: "running" }, incomplete: ["active"] },
      tree: {
        calls: [{ status: "unfinished", children: [{ path: "0/0", status: "unfinished", input: "no object" }] }],
      },
    });
    // Sealed for another place.
    await pool.query(
      `UPDATE dbos.operation_outputs SET output = (SELECT output FROM dbos.operation_outputs WHERE function_id = 0)
       WHERE function_id = 1`,
    );
    expect(await refusalOf(readSavedRun("one", options))).toEqual({
      ...{ status: 500, code: "internal", reason: "damaged_run" },
    });
  });

  it("is told as one that never was to who may not see it, also when the right is lost meanwhile", async () => {
    const { viaWith } = await saved("SUCCESS", telling);
    expect(await refusalOf(readSavedRun("two", await viaWith()))).toEqual(missing);
    for (const allowed of [0, 1]) {
      const asked: string[] = [];
      const mayReadRun: SavedServices["mayReadRun"] = (_session, _principal, runId) =>
        Promise.resolve(asked.push(runId) <= allowed);
      expect(await refusalOf(readSavedRun("one", await viaWith({ mayReadRun })))).toEqual(missing);
      expect(asked).toEqual(["one", "one"]);
    }
  });

  it("is waited for no longer than its time if nobody tells the right to it a second time", async () => {
    const { viaWith } = await saved("SUCCESS", telling);
    const late = new AbortController();
    const timeoutOf = AbortSignal.timeout.bind(AbortSignal);
    const timeout = vi.spyOn(AbortSignal, "timeout");
    timeout.mockImplementation(ms => (ms === 30_000 ? late.signal : timeoutOf(ms)));
    onTestFinished(() => {
      timeout.mockRestore();
    });
    let asked = 0;
    const mayReadRun = () => {
      asked += 1;
      if (asked === 1) {
        return Promise.resolve(true);
      }
      late.abort();
      return new Promise<never>(() => undefined);
    };
    const waiting = setTimeout(2_000, "it still waits", { ref: false });
    const answered = refusalOf(readSavedRun("one", await viaWith({ mayReadRun })));
    expect(await Promise.race([answered, waiting])).toEqual({ status: 504, code: "timeout" });
  });

  it("is refused while two others are read, and read again once those who asked for them have left", async () => {
    const { database, client, pool, appWith } = await saved("SUCCESS", telling);
    const listed: unknown[] = [];
    const listWorkflows = (options: GetWorkflowsInput) => client.listWorkflows((listed.push(options), options));
    const tree = await treesOf(database, undefined, { library: { listWorkflows } });
    const readings: Promise<unknown>[] = [];
    const read: typeof tree = (...asked) => {
      const reading = tree(...asked);
      readings.push(reading);
      return reading;
    };
    const selection = vi.fn(noRuns.selection);
    const app = appWith({ runs: { ...noRuns, read, selection } });
    const answerTo = async (signal = new AbortController().signal) =>
      (await app.request("/v2/runs/one", { headers: { Host: "localhost" }, signal })).json();
    const locking = await pool.connect();
    onTestFinished(() => {
      locking.release(true);
    });
    await locking.query("BEGIN; LOCK TABLE dbos.operation_outputs");
    const leaving = new AbortController();
    const left = [answerTo(leaving.signal), answerTo(leaving.signal)];
    const waiting = "SELECT FROM pg_locks WHERE relation = 'dbos.operation_outputs'::regclass AND NOT granted";
    await expect.poll(async () => (await pool.query(waiting)).rowCount, patience).toBe(2);
    expect(await answerTo()).toEqual({ code: "busy" });
    leaving.abort();
    const aborted = { code: "invalid", reason: "aborted" };
    expect(await Promise.all(left)).toEqual([aborted, aborted]);
    await locking.query("ROLLBACK");
    await Promise.allSettled(readings);
    expect(listed).toEqual([]);
    expect(selection).not.toHaveBeenCalled();
    expect(await answerTo()).toMatchObject({ run: { runId: "one" } });
  });

  it("is stopped a little after it was asked to, and asked again it tells of the first request", async () => {
    const workspace = await runningWorkspace(url(), opening);
    const { pool, runs, server } = workspace;
    const { viaOf } = await apiOn(workspace);
    const via = await viaOf({ runs: { ...noRuns, stop: asking => askToCancel(pool, asking) } });
    const runId = await queued(workspace, startOf(workspace));
    server.present.onSend = () => new Promise(() => undefined);
    await carryingOut(workspace);
    await vi.waitFor(() => {
      expect(server.calls).toHaveLength(1);
    }, patience);
    const first = await cancelSavedRun(runId, {}, { via });
    expect(first).toEqual({ state: "recorded", requestedAt: expect.any(Number) as number });
    const confirmed = { ...first, resolution: "confirmed" };
    await expect.poll(() => cancelSavedRun(runId, {}, { via }), patience).toEqual(confirmed);
    expect(await runs()).toMatchObject([{ id: runId, status: "CANCELLED" }]);
  });

  it("is not asked to stop once it has ended, nor by who may not do so or may not see it, but for one who leaves", async () => {
    const { pool, storeAll } = await classifiedWorld();
    await storeAll({ ended: { at }, active: { at, status: "PENDING" } });
    const { appWith, viaOf } = await apiWorkspace(url(), opening);
    const runs: SavedServices["runs"] = { ...noRuns, stop: asking => askToCancel(pool, asking) };
    const stopping = async (runId: string, others: Partial<SavedServices> = {}) =>
      cancelSavedRun(runId, {}, { via: await viaOf({ runs, ...others }) });
    const never = () => Promise.resolve(false);
    expect(await stopping("ended")).toEqual({ state: "ended" });
    expect(await refusalOf(stopping("active", { mayStop: never }))).toEqual({ status: 403, code: "forbidden" });
    expect(await refusalOf(stopping("active", { mayReadRun: never }))).toEqual(missing);
    expect(await refusalOf(stopping("gone"))).toEqual(missing);
    const stored = async () => (await pool.query("SELECT run_id FROM quasit_run_cancellation")).rows as unknown[];
    expect(await stored()).toEqual([]);
    const leaving = new AbortController();
    const mayReadRun = () => {
      leaving.abort();
      return Promise.resolve(true);
    };
    const headers = { Host: "localhost", "Content-Type": "application/json" };
    const request = { method: "POST", headers, body: "{}", signal: leaving.signal };
    await appWith({ runs, mayReadRun }).request("/v2/runs/active/cancel", request);
    expect(await stored()).toEqual([{ run_id: "active" }]);
  });
});
