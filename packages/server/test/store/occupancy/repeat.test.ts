import { expect, it } from "vitest";

import { conflict, noon, poll, run, second, withOccupancy, workflowId } from "./fixture.js";

withOccupancy("a hand-off that was not made", ({ guardedly, segments }) => {
  const toRun = { pollId: poll.id, runId: run.id };

  it("is refused though the run was queued as the poll closed", async () => {
    await guardedly(store => store.open(workflowId, poll, noon));
    const at = noon + second;
    await guardedly(store => store.close(workflowId, poll, { terminalAt: at, settledAt: at }));
    await guardedly(store => store.open(workflowId, run, at));
    const recorded = await segments();
    await expect(guardedly(store => store.handOff(workflowId, toRun, at))).rejects.toThrow(conflict);
    expect(await segments()).toEqual(recorded);
  });

  it("is refused though another run was queued as the poll handed off", async () => {
    await guardedly(store => store.open(workflowId, poll, noon));
    const at = noon + second;
    await guardedly(store => store.handOff(workflowId, toRun, at));
    await guardedly(store => store.open(workflowId, { kind: "run", id: "other" }, at));
    const recorded = await segments();
    const toOther = { pollId: poll.id, runId: "other" };
    await expect(guardedly(store => store.handOff(workflowId, toOther, at))).rejects.toThrow(conflict);
    expect(await segments()).toEqual(recorded);
  });
});

withOccupancy("a caller that repeats a commit it could not confirm", ({ guardedly }) => {
  const other = { kind: "run", id: "other" } as const;
  const at = noon + second;
  const check = { overlap: true, now: noon + 5 * second, handingOffPollId: poll.id };
  const settled = { terminalAt: noon + 3 * second, settledAt: noon + 3 * second };

  it.each([
    {
      made: "handed off",
      make: async () => {
        await guardedly(store => store.open(workflowId, poll, noon));
        await guardedly(store => store.handOff(workflowId, { pollId: poll.id, runId: run.id }, at));
      },
    },
    { made: "opened", make: () => guardedly(store => store.open(workflowId, run, at)) },
  ])("learns that its run was $made, though a run blocks the start", async ({ make }) => {
    expect(await guardedly(store => store.latest(workflowId, run))).toBeUndefined();
    await make();
    const queued = { ...run, phase: "queued", startAt: at };
    expect(await guardedly(store => store.blocker(workflowId, check))).toMatchObject(queued);
    expect(await guardedly(store => store.latest(workflowId, run))).toMatchObject(queued);

    await guardedly(store => store.enter(workflowId, { runId: run.id, generation: 0 }, noon + 2 * second));
    await guardedly(store => store.close(workflowId, run, settled));
    await guardedly(store => store.open(workflowId, other, noon + 4 * second));
    expect(await guardedly(store => store.blocker(workflowId, check))).toMatchObject(other);
    expect(await guardedly(store => store.latest(workflowId, run))).toMatchObject({
      ...run,
      phase: "running",
      endAt: noon + 3 * second,
    });
    expect(await guardedly(store => store.latest("another", run))).toBeUndefined();
  });
});
