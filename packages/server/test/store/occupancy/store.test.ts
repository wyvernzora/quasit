import { expect, it } from "vitest";

import { postgresOccupancyStore } from "../../../src/store/occupancy/store.js";

import { begin, conflict, noon, poll, run, second, type Store, withOccupancy, workflowId } from "./fixture.js";

withOccupancy("the occupancy of a workflow", ({ sessions, guardedly, blocking, segments }) => {
  it.each([
    { entered: "after", enterAt: noon + 2 * second, blocker: "queued" },
    { entered: "at", enterAt: noon, blocker: undefined },
    { entered: "before", enterAt: noon - second, blocker: undefined },
  ])("a run entered $entered noon answers $blocker for a late noon tick with overlap", async ({ enterAt, blocker }) => {
    await guardedly(store => store.open(workflowId, run, noon - 2 * second));
    await guardedly(store => store.enter(workflowId, { runId: run.id, generation: 0 }, enterAt));
    const late = noon + 5 * second;
    expect(await blocking(true, late, noon)).toBe(blocker);
    expect(await blocking(true, late)).toBeUndefined();
    expect(await blocking(false, late, noon)).toBeDefined();
  });

  it("an old poll blocks through a new generation until its run is queued at the same instant", async () => {
    await guardedly(store => store.open(workflowId, poll, noon));
    const { pool, session, rival } = sessions();
    await pool.query("UPDATE guard SET generation = 2");
    expect(await blocking(true, noon + second)).toBe("poll");

    await begin(session);
    const store = postgresOccupancyStore(session);
    const at = noon + 2 * second;
    expect(await store.blocker(workflowId, { overlap: true, now: at, handingOffPollId: "other" })).toMatchObject(poll);
    expect(await store.blocker(workflowId, { overlap: true, now: at, handingOffPollId: poll.id })).toBeUndefined();
    await store.handOff(workflowId, { pollId: poll.id, runId: run.id }, at);
    const seenBefore = postgresOccupancyStore(pool).blocker(workflowId, { overlap: true, now: at });
    expect(await seenBefore).toMatchObject(poll);

    const successor = guardedly(waiting => waiting.blocker(workflowId, { overlap: true, now: at }), rival);
    const blocked = "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
    await expect.poll(async () => (await pool.query(blocked)).rowCount, { timeout: 10_000 }).toBe(1);
    await session.query("COMMIT");
    expect(await successor).toMatchObject({ ...run, phase: "queued", startAt: at });
    expect(await segments()).toEqual([
      [poll.id, "poll", noon, at],
      [run.id, "queued", at, null],
    ]);
  });

  it("another target blocks a poll's hand-off", async () => {
    await guardedly(store => store.open(workflowId, poll, noon));
    await guardedly(store => store.open(workflowId, { kind: "run", id: "manual" }, noon + second));
    const check = { overlap: true, now: noon + 2 * second, handingOffPollId: poll.id };
    expect(await guardedly(store => store.blocker(workflowId, check))).toMatchObject({ id: "manual", phase: "queued" });
    const before = await segments();
    const toManual = guardedly(store => store.handOff(workflowId, { pollId: poll.id, runId: "manual" }, noon + second));
    await expect(toManual).rejects.toThrow(conflict);
    expect(await segments()).toEqual(before);

    await guardedly(store => store.handOff(workflowId, { pollId: poll.id, runId: run.id }, noon + 3 * second));
    const recorded = await segments();
    const anotherRun = guardedly(store =>
      store.handOff(workflowId, { pollId: poll.id, runId: "rival" }, noon + 4 * second),
    );
    await expect(anotherRun).rejects.toThrow(conflict);
    expect(await segments()).toEqual(recorded);
  });

  it("completed runs cover a due instant up to their end, and only of their workflow", async () => {
    for (const [id, startAt] of [
      ["before", noon - 3 * second],
      ["after", noon + 2 * second],
    ] as const) {
      const endAt = startAt + 3 * second;
      await guardedly(store => store.open(workflowId, { kind: "run", id }, startAt));
      await guardedly(store => store.enter(workflowId, { runId: id, generation: 0 }, startAt));
      await guardedly(store =>
        store.close(workflowId, { kind: "run", id, generation: 0 }, { terminalAt: startAt, settledAt: endAt }),
      );
    }
    const late = noon + 10 * second;
    expect(await blocking(false, late, noon - 1)).toBe("running");
    expect(await blocking(false, late, noon)).toBeUndefined();
    expect(await blocking(false, late, noon + 2 * second)).toBe("running");
    expect(await blocking(false, late, noon + 5 * second)).toBeUndefined();
    expect(await blocking(false, late)).toBeUndefined();
    const other = { overlap: false, now: late, dueAt: noon - 1 };
    expect(await guardedly(store => store.blocker("another", other))).toBeUndefined();
  });

  it("an entered run blocks with overlap only once it is cancelled, until its outcome is final and its work has ended", async () => {
    await guardedly(store => store.open(workflowId, run, noon));
    await guardedly(store => store.enter(workflowId, { runId: run.id, generation: 0 }, noon + second));
    expect(await blocking(true, noon + second)).toBeUndefined();
    expect(await blocking(false, noon + second)).toBe("running");
    await guardedly(store => store.drain(workflowId, { runId: run.id, generation: 0 }, noon + 2 * second));
    expect(await blocking(true, noon + 2 * second)).toBe("draining");
    expect(await blocking(false, noon + 2 * second)).toBe("draining");

    const unsettled = { terminalAt: noon + 3 * second } as { terminalAt: number; settledAt: number };
    await expect(guardedly(store => store.close(workflowId, run, unsettled))).rejects.toThrow("not a finite number");
    expect(await blocking(true, noon + 4 * second)).toBe("draining");
    const settled = { terminalAt: noon + 3 * second, settledAt: noon + 5 * second };
    await guardedly(store => store.close(workflowId, run, settled));
    expect(await blocking(true, noon + 5 * second - 1)).toBe("draining");
    expect(await blocking(true, noon + 5 * second)).toBeUndefined();
  });

  it("a hand-off that is rolled back leaves the poll as it was", async () => {
    await guardedly(store => store.open(workflowId, poll, noon));
    const failed = guardedly(async store => {
      await store.handOff(workflowId, { pollId: poll.id, runId: run.id }, noon + second);
      throw new Error("rolled back");
    });
    await expect(failed).rejects.toThrow("rolled back");
    expect(await segments()).toEqual([[poll.id, "poll", noon, null]]);
    const seen = await guardedly(
      store => store.blocker(workflowId, { overlap: true, now: noon + second }),
      sessions().rival,
    );
    expect(seen).toMatchObject(poll);
  });

  it("a transition made again keeps every recorded boundary", async () => {
    const steps: ((store: Store, at: number) => Promise<unknown>)[] = [
      (store, at) => store.open(workflowId, poll, at),
      (store, at) => store.handOff(workflowId, { pollId: poll.id, runId: run.id }, at),
      (store, at) => store.enter(workflowId, { runId: run.id, generation: 0 }, at),
      (store, at) => store.drain(workflowId, { runId: run.id, generation: 0 }, at),
      (store, at) => store.close(workflowId, run, { terminalAt: at, settledAt: at }),
    ];
    for (const [index, step] of steps.entries()) {
      await guardedly(store => step(store, noon + index));
      const recorded = await segments();
      for (const repeated of steps.slice(0, index + 1)) {
        await guardedly(store => repeated(store, noon + second));
      }
      expect(await segments()).toEqual(recorded);
    }
    expect(await segments()).toEqual([
      [poll.id, "poll", noon, noon + 1],
      [run.id, "queued", noon + 1, noon + 2],
      [run.id, "running", noon + 2, noon + 3],
      [run.id, "draining", noon + 3, noon + 4],
    ]);
  });

  it("a transition that conflicts or goes back in time writes nothing", async () => {
    await guardedly(store => store.open(workflowId, run, noon));
    const early = { terminalAt: noon - 1, settledAt: noon - 1 };
    const settled = { terminalAt: noon + 1, settledAt: noon + 1 };
    const refusals: [(store: Store) => Promise<unknown>, string][] = [
      [store => store.enter(workflowId, { runId: run.id, generation: 0 }, noon - 1), conflict],
      [store => store.enter("another", { runId: run.id, generation: 0 }, noon), conflict],
      [store => store.enter(workflowId, { runId: "unknown", generation: 0 }, noon), conflict],
      [store => store.enter(workflowId, { runId: run.id, generation: 0 }, NaN), "not a finite number"],
      [store => store.open("another", run, noon), "Execution occupies another workflow"],
      [store => store.close(workflowId, run, early), "cannot be closed"],
      [store => store.close(workflowId, poll, early), "cannot be closed"],
      [store => store.close(workflowId, run, { terminalAt: NaN, settledAt: noon }), "not a finite number"],
      [store => store.close("another", run, settled), "cannot be closed"],
    ];
    const { session } = sessions();
    for (const [transition, message] of refusals) {
      await begin(session);
      await expect(transition(postgresOccupancyStore(session))).rejects.toThrow(message);
      // Before the rollback, which would hide what a refusal wrote.
      expect(await segments(session)).toEqual([[run.id, "queued", noon, null]]);
      await session.query("ROLLBACK");
    }
    await guardedly(store => store.drain(workflowId, { runId: run.id, generation: 0 }, noon + 1));
    await expect(
      guardedly(store => store.enter(workflowId, { runId: run.id, generation: 0 }, noon + 2)),
    ).rejects.toThrow(conflict);
    await guardedly(store => store.close(workflowId, run, settled));
    await expect(guardedly(store => store.close("another", run, settled))).rejects.toThrow("cannot be closed");
  });

  it("an ended poll and an ended draining run cover a due instant until the later of outcome and settlement", async () => {
    await guardedly(store => store.open(workflowId, poll, noon));
    await guardedly(store =>
      store.close(workflowId, poll, { terminalAt: noon + 2 * second, settledAt: noon + second }),
    );
    await guardedly(store => store.open(workflowId, run, noon + 3 * second));
    await guardedly(store => store.drain(workflowId, { runId: run.id, generation: 0 }, noon + 3 * second));
    const settled = { terminalAt: noon + 4 * second, settledAt: noon + 5 * second };
    await guardedly(store => store.close(workflowId, run, settled));
    const late = noon + 9 * second;
    expect(await blocking(true, late, noon + 2 * second - 1)).toBe("poll");
    expect(await blocking(true, late, noon + 2 * second)).toBeUndefined();
    expect(await blocking(true, late, noon + 5 * second - 1)).toBe("draining");
  });

  it("a run with the ID of the poll that hands off blocks it", async () => {
    await guardedly(store => store.open(workflowId, { kind: "run", id: poll.id }, noon));
    const check = { overlap: true, now: noon, handingOffPollId: poll.id };
    expect(await guardedly(store => store.blocker(workflowId, check))).toMatchObject({ kind: "run", id: poll.id });
  });
});
