import { expect, it, vi } from "vitest";

import { decideSlot, type SlotJoining } from "../../../src/store/schedules/decide.js";
import { scheduledRunId } from "../../../src/store/schedules/slot.js";
import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";
import {
  admitMadeUp,
  minute,
  noon,
  scheduleFacts,
  scheduledWorkspace,
  type ScheduledWorkspace,
  scheduleNamed,
  second,
  slotAt,
} from "../../support/store/schedules.js";

vi.setConfig({ testTimeout: 60_000 });

const runId = scheduledRunId(slotAt());
const refusing: SlotJoining["available"] = () => Promise.resolve({ kind: "refused", error: "invalid" });
const closed: SlotJoining["available"] = () => Promise.resolve({ kind: "closed", waitUntil: Infinity });
const failing = "INSERT INTO quasit_failure_episode VALUES ('target_refusal', 'automation-1', 1, true)";
const occupied = (startAt: number, endAt: number | null) => `INSERT INTO quasit_workflow_occupancy
  VALUES ('automation-1', 'run', 'run-0', 'running', 0, NULL, ${String(startAt)}, ${String(endAt)})`;

const outcomes = [
  { what: "a run that can start", before: failing, decision: { disposition: "admitted", runId }, isFailing: false },
  {
    ...{ what: "a slot during a run that has ended since", before: occupied(noon - minute, noon + 1) },
    ...{ available: closed, decision: { disposition: "busy" }, isFailing: false },
  },
  {
    ...{ what: "a run that began after the slot", before: `${failing}; ${occupied(noon + 1, null)}` },
    ...{ decision: { disposition: "busy" }, isFailing: true },
  },
  {
    ...{ what: "a run beside another where overlap is allowed", before: occupied(noon - minute, null), overlap: true },
    ...{ decision: { disposition: "admitted", runId }, isFailing: false },
  },
  {
    ...{ what: "a run that is refused", before: "", available: refusing },
    ...{ decision: { disposition: "refused", reason: "invalid" }, isFailing: true },
  },
] as const;

const guardWith = (sql: string) => (world: ScheduledWorkspace) => world.change(sql);
const hourly = { schedule: scheduleNamed("1 * * * *"), overlap: true, facts: scheduleFacts };

const refusals: [string, string, (world: ScheduledWorkspace) => unknown][] = [
  ["an automation that was removed", "unknown", guardWith("retired = true")],
  ["a schedule that is off", "disabled", world => (world.live.now = undefined)],
  ["a time that the schedule does not name", "disabled", world => (world.live.now = hourly)],
  ["a slot before the timer took effect", "not_in_effect", guardWith(`effective_at = ${String(noon + 1)}`)],
  ["a slot that was given up", "discarded", guardWith(`discarded_through = ${String(noon)}`)],
  ["a slot more than 30 seconds ago", "untimely", world => world.setClock(noon + 30 * second + 1)],
  ["a slot in 30 seconds", "untimely", world => world.setClock(noon - 30 * second)],
];

withPostgres("the decision of a slot", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each(outcomes)("is made once for $what", async given => {
    const { pool, decide, rows, health, occupied: segments, runs, ...world } = await scheduledWorkspace(url(), opening);
    await pool.query(given.before);
    world.live.now = { schedule: scheduleNamed("* * * * *"), overlap: "overlap" in given, facts: scheduleFacts };
    const isStarted = given.decision.disposition === "admitted";
    const decided = { state: "decided", decision: { ...slotAt(), ...given.decision } };
    expect(await decide(slotAt(), "available" in given ? { available: given.available } : {})).toEqual(decided);
    expect(await health()).toEqual({ source: false, target: given.isFailing });
    const events = "SELECT kind, reason, failed_task_id AS id, task, source, name FROM quasit_failure_event";
    const { name, targetId: id } = scheduleFacts;
    const refusal = { kind: "target_refusal", reason: "invalid", id, task: "Tidy the files", source: null, name };
    expect((await pool.query(events)).rows).toEqual(given.decision.disposition === "refused" ? [refusal] : []);
    expect((await segments()).filter(one => (one as { id: string }).id === runId)).toEqual(
      isStarted ? [{ id: runId, phase: "queued", isOpen: true }] : [],
    );
    expect(await runs(runId)).toBe(Number(isStarted));
    const counts = "SELECT action_generation AS action, timer_generation AS timer FROM quasit_schedule_decision";
    expect((await pool.query(counts)).rows).toEqual([{ action: "3", timer: "5" }]);
    await world.change("timer_generation = 6, retired = true");
    const before = await rows();
    for (const available of [refusing, closed]) {
      expect(await decide(slotAt(), { available })).toEqual(decided);
    }
    expect(await rows()).toEqual(before);
  });

  it.each(refusals)("is not made for %s, which is %s", async (_, reason, happen) => {
    const world = await scheduledWorkspace(url(), opening);
    await happen(world);
    const before = await world.rows();
    expect(await world.decide()).toEqual({ state: "refused", reason });
    expect(await world.rows()).toEqual(before);
  });

  it("is made once by two that ask at once", async () => {
    const { asRival, onTestClock, present, blocked } = await scheduledWorkspace(url(), opening);
    // The first goes on only once the second waits for it.
    const enqueue = vi.fn<SlotJoining["enqueue"]>(async (session, runId) => {
      await admitMadeUp(session, runId);
      await blocked();
    });
    const joining: SlotJoining = { present, available: () => Promise.resolve({ kind: "open" }), enqueue };
    const asking = () =>
      asRival(async session => {
        await onTestClock(session);
        return decideSlot(session, slotAt(), joining);
      });
    const admitted = { state: "decided", decision: { ...slotAt(), disposition: "admitted", runId } };
    expect(await Promise.all([asking(), asking()])).toEqual([admitted, admitted]);
    expect(enqueue).toHaveBeenCalledOnce();
  });

  it("is not made again after the clock went back, though a later one has replaced it", async () => {
    const { decide, change, setClock, pool, rows } = await scheduledWorkspace(url(), opening);
    const admitted = await decide();
    for (const at of [noon + minute, noon + 2 * minute]) {
      await setClock(at);
      expect(await decide(slotAt(at))).toMatchObject({ decision: { disposition: "busy" } });
    }
    await pool.query("UPDATE quasit_workflow_occupancy SET end_at = start_at");
    await change("timer_generation = 7");
    const before = await rows();
    await setClock(noon + minute);
    expect(await decide(slotAt(noon + minute, 7n))).toEqual({ state: "refused", reason: "passed" });
    await setClock(noon);
    expect(await decide(slotAt(noon, 7n))).toEqual(admitted);
    expect(await rows()).toEqual(before);
  });

  it("is not made by a timer that was replaced, nor made again by its successor", async () => {
    const { decide, change, setClock, rows, runs } = await scheduledWorkspace(url(), opening);
    const first = await decide();
    expect(first).toMatchObject({ decision: { disposition: "admitted", timerGeneration: 5n } });
    await change(`timer_generation = 7, effective_at = ${String(noon - second)}`);
    const before = await rows();
    expect(await decide(slotAt(noon, 7n))).toEqual(first);
    expect(await runs(scheduledRunId(slotAt(noon, 7n)))).toBe(0);
    await setClock(noon + minute);
    expect(await decide(slotAt(noon + minute))).toEqual({ state: "refused", reason: "stale" });
    expect(await rows()).toEqual(before);
    const next = slotAt(noon + minute, 7n);
    expect(await decide(next)).toEqual({ state: "decided", decision: { ...next, disposition: "busy" } });
  });

  it("waits for a gate that is closed, and is made once it opens", async () => {
    const { decide, rows } = await scheduledWorkspace(url(), opening);
    const before = await rows();
    expect(await decide(slotAt(), { available: closed })).toEqual({ state: "pending" });
    expect(await rows()).toEqual(before);
    expect(await decide()).toMatchObject({ decision: { disposition: "admitted" } });
  });

  it("leaves nothing when its run cannot be queued, and can then be made", async () => {
    const { decide, rows, runs, pool } = await scheduledWorkspace(url(), opening);
    await pool.query(failing);
    const before = await rows();
    const failure = new Error("The run cannot be queued");
    await expect(decide(slotAt(), { enqueue: () => Promise.reject(failure) })).rejects.toBe(failure);
    expect(await rows()).toEqual(before);
    expect(await decide()).toMatchObject({ decision: { disposition: "admitted", runId } });
    expect(await runs(runId)).toBe(1);
  });

  it.each([
    ["found by the next owner when only the answer to its commit was lost", true],
    ["made by the next owner when its commit never arrived", false],
  ])("is %s", async (_, arrives) => {
    const { loseCommit, decide, takeOver, runs } = await scheduledWorkspace(url(), opening);
    await loseCommit(arrives, () => decide());
    const { database } = await takeOver();
    expect(await runs(runId)).toBe(Number(arrives));
    const disposition = arrives ? "admitted" : "refused";
    expect(await decide(slotAt(), { database, available: refusing })).toMatchObject({ decision: { disposition } });
  });

  it("is not made for an instant that is a fraction or no number", async () => {
    const { decide } = await scheduledWorkspace(url(), opening);
    for (const at of [noon + 0.5, NaN]) {
      await expect(decide(slotAt(at))).rejects.toMatchObject({ code: "invalid" });
    }
  });
});
