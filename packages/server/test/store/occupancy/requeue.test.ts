import { expect, it } from "vitest";

import { conflict, noon, run, second, type Store, withOccupancy, automationId } from "./fixture.js";

withOccupancy("a run that returns to the queue", ({ guardedly, blocking, segments }) => {
  const generation = (number: number) => ({ runId: run.id, generation: number });
  const requeued = (number: number, at: number) =>
    expect(guardedly(store => store.requeue(automationId, generation(number), at))).resolves.toMatchObject({
      phase: "queued",
      generation: number,
    });

  it("keeps every interval, and only the ones in the queue block a late start with overlap", async () => {
    await guardedly(store => store.open(automationId, run, noon));
    await guardedly(store => store.enter(automationId, generation(0), noon + second));
    await requeued(1, noon + 2 * second);
    await guardedly(store => store.enter(automationId, generation(1), noon + 3 * second));
    await requeued(2, noon + 4 * second);
    await guardedly(store => store.enter(automationId, generation(2), noon + 5 * second));

    const intervals = [
      [run.id, "queued", noon, noon + second],
      [run.id, "running", noon + second, noon + 2 * second],
      [run.id, "queued", noon + 2 * second, noon + 3 * second],
      [run.id, "running", noon + 3 * second, noon + 4 * second],
      [run.id, "queued", noon + 4 * second, noon + 5 * second],
      [run.id, "running", noon + 5 * second, null],
    ];
    expect(await segments()).toEqual(intervals);
    const late = noon + 9 * second;
    expect(await blocking(true, late, noon + 2.5 * second)).toBe("queued");
    expect(await blocking(true, late, noon + 1.5 * second)).toBeUndefined();
    expect(await blocking(true, late, noon + 3.5 * second)).toBeUndefined();

    const requeuedAgain = await guardedly(store => store.requeue(automationId, generation(1), late));
    expect(requeuedAgain).toMatchObject({ startAt: noon + 2 * second, endAt: noon + 3 * second });
    expect(await segments()).toEqual(intervals);
  });

  it("is not entered by a late executor of the generation before", async () => {
    await guardedly(store => store.open(automationId, run, noon));
    await guardedly(store => store.enter(automationId, generation(0), noon + second));
    await requeued(1, noon + 2 * second);
    const queued = await segments();
    const lateEntry = await guardedly(store => store.enter(automationId, generation(0), noon + 3 * second));
    expect(lateEntry).toMatchObject({ phase: "running", generation: 0, endAt: noon + 2 * second });
    expect(await segments()).toEqual(queued);
    expect(await blocking(true, noon + 3 * second)).toBe("queued");
  });

  it("drains, then closes, in the generation it is in", async () => {
    await guardedly(store => store.open(automationId, run, noon));
    await guardedly(store => store.enter(automationId, generation(0), noon));
    await requeued(1, noon + second);
    const drain = (at: number) => guardedly(store => store.drain(automationId, generation(1), at));
    const draining = await drain(noon + 2 * second);
    expect(draining).toMatchObject({ phase: "draining", generation: 1 });
    expect(await drain(noon + 3 * second)).toEqual(draining);
    const settled = { terminalAt: noon + 4 * second, settledAt: noon + 4 * second };
    await guardedly(store => store.close(automationId, { ...run, generation: 1 }, settled));
    expect(await blocking(false, noon + 4 * second)).toBeUndefined();
  });

  it("is neither entered, drained nor closed by an owner of an older generation", async () => {
    await guardedly(store => store.open(automationId, run, noon));
    await guardedly(store => store.enter(automationId, generation(0), noon + second));
    await requeued(1, noon + 2 * second);
    await guardedly(store => store.enter(automationId, generation(1), noon + 3 * second));
    await requeued(2, noon + 4 * second);
    const recorded = await segments();
    const at = noon + 5 * second;

    const ranBefore = { phase: "running", generation: 0, endAt: noon + 2 * second };
    expect(await guardedly(store => store.drain(automationId, generation(0), at))).toMatchObject(ranBefore);
    expect(await guardedly(store => store.enter(automationId, generation(0), at))).toMatchObject(ranBefore);
    const staleClose = guardedly(store => store.close(automationId, run, { terminalAt: at, settledAt: at }));
    await expect(staleClose).rejects.toThrow("cannot be closed");
    expect(await segments()).toEqual(recorded);

    const open = { ...run, phase: "queued", generation: 2, startAt: noon + 4 * second, endAt: null };
    expect(await guardedly(store => store.latest(automationId, run))).toMatchObject(open);
    await guardedly(store => store.close(automationId, { ...run, generation: 2 }, { terminalAt: at, settledAt: at }));
    expect(await guardedly(store => store.latest(automationId, run))).toMatchObject({ ...open, endAt: at });
    const unknown = { ...run, generation: 3 };
    const unknownClose = guardedly(store => store.close(automationId, unknown, { terminalAt: at, settledAt: at }));
    await expect(unknownClose).rejects.toThrow("cannot be closed");
  });

  it("is refused a generation that does not follow the one that runs", async () => {
    await guardedly(store => store.open(automationId, run, noon));
    const notRunning = guardedly(store => store.requeue(automationId, generation(1), noon));
    await expect(notRunning).rejects.toThrow(conflict);
    await guardedly(store => store.enter(automationId, generation(0), noon));
    const recorded = await segments();
    const refusals: [(store: Store) => Promise<unknown>, string][] = [
      [store => store.requeue(automationId, generation(2), noon), conflict],
      [store => store.enter(automationId, generation(1), noon), conflict],
      [store => store.requeue(automationId, generation(0), noon), "Occupancy generation"],
      [store => store.requeue(automationId, generation(1.5), noon), "Occupancy generation"],
    ];
    for (const [transition, message] of refusals) {
      await expect(guardedly(transition)).rejects.toThrow(message);
    }
    expect(await segments()).toEqual(recorded);
  });
});
