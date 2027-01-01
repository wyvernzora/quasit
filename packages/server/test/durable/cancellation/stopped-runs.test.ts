import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, onTestFinished, vi } from "vitest";

import { runQueue } from "../../../dist/durable/library.js";
import {
  asking,
  classified,
  holdingDecidedCommits,
  holdingDecisions,
  holdingPasses,
  holdingStep,
  libraryTellsNothing,
} from "../../support/durable/asking.ts";
import { change, facts } from "../../support/durable/cancelling.ts";
import { runsTime } from "../../support/durable/clock.ts";
import { unhandledRejections } from "../../support/durable/closing.ts";
import { deafTool } from "../../support/durable/deaf-tool.ts";
import { taskOf, toolOf } from "../../support/durable/graph.ts";
import { admitted, hostedDatabase, outline, patience, scriptOf, statusOf } from "../../support/durable/hosted.ts";
import { gate, launchedLibrary } from "../../support/durable/library.ts";
import { interruptions } from "../../support/durable/recorded.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { takeOver } from "../../support/durable/sending.ts";
import { outputOfRun, settled, startSourced } from "../../support/durable/sourced.ts";
import { startHere } from "../../support/durable/started-here.ts";
import { durableTest } from "../../support/durable/test.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { events, type Handler } from "../../support/durable/world.ts";
import { repository } from "../../support/ref-workspace.js";

const list = "list a.sentinel sentinel-1";
const call = "a/one a.sentinel sentinel-1";
const opened = ["0 5", "1 5:5:0:open", "2 5:5:0:enter", "3 5:5:0/0:call"];

/** What its first call fails with would end the run as a success. */
const catching: Handler = async ({ call }) => ({ first: await settled(call("a_one", {})) });

/** As `catching`, once the gate has opened. */
const callingAfter =
  (begun: ReturnType<typeof gate>): Handler =>
  async ({ call, drained }) => {
    await begun.pass();
    const first = settled(call("a_one", {}));
    // What was reported before came before there was a call to wait for.
    drained?.();
    return { first: await first };
  };

function serverOf(tool = toolOf("a/one")) {
  const world = scripted({ a: [tool] });
  const server = {
    connections: world.connections,
    tools: [],
    policy: () => true,
    checkOwner: () => Promise.resolve(),
  };
  return { world, server };
}

const start = (durable: DurableWorker, { server }: ReturnType<typeof serverOf>, root = catching) =>
  startSourced(durable, server, [taskOf("root", ["a/one"])], { handlers: { root } });

/** Another run, which goes on meanwhile and ends well. */
async function expectHealthyNeighbour(durable: DurableWorker) {
  const id = await start(durable, serverOf());
  await expect(outputOfRun(durable, id)).resolves.toEqual({ first: { from: "a/one", input: {} } });
}

/** Let the request be decided, and expect that the run ended as that and did nothing more. */
async function expectCancelled(durable: DurableWorker, id: string, decisions: ReturnType<typeof holdingDecisions>) {
  expect(await facts(durable.database, id)).toMatchObject({ status: "PENDING", resolution: null });
  await expectNeighbourWhileHeld(durable, id);
  decisions.open();
  await expect.poll(() => facts(durable.database, id), patience).toMatchObject({ resolution: "confirmed" });
  await expect(durable.runs().result(id)).rejects.toThrow("cancelled");
  await expect.poll(() => durable.runs().isUnderWay(id), patience).toBe(false);
  expect(await classified(durable, id)).toEqual({ status: "cancelled" });
}

/** The held run has not ended, and holds no other. */
async function expectNeighbourWhileHeld(durable: DurableWorker, id: string) {
  await expectHealthyNeighbour(durable);
  expect(await statusOf(durable.database, id)).toBe("PENDING");
}

durableTest(
  "a result whose place is taken sends nothing once its run is asked to be cancelled",
  async ({ durable }) => {
    const given = serverOf();
    const { ask } = asking(durable.database);
    const begun = gate();
    const id = await start(durable, given, callingAfter(begun));
    await expect.poll(begun.come, patience).toBe(1);
    const turn = holdingStep(id, 4);
    const decisions = holdingDecisions();
    begun.open();
    await expect.poll(turn.come, patience).toBe(1);
    await ask(id);
    await expect.poll(decisions.come, patience).toBe(1);
    turn.open();
    await expectCancelled(durable, id, decisions);
    expect(given.world.requests).toEqual([list]);
    expect(await outline(durable.database, id)).toEqual(opened);
  },
);

durableTest.for([
  { when: "as its sources are asked", nth: 1, requests: [list], steps: [] },
  { when: "as the source of its call lists", nth: 2, requests: [list, list], steps: opened },
])("a run that is asked to be cancelled $when does no more", async ({ nth, requests, steps }, { durable }) => {
  const given = serverOf();
  const { ask } = asking(durable.database);
  const listing = gate();
  let lists = 0;
  given.world.answer("a", async () => {
    await (++lists === nth && listing.pass());
    return [toolOf("a/one")];
  });
  const id = await start(durable, given);
  await expect.poll(listing.come, patience).toBe(1);
  const decisions = holdingDecisions();
  await ask(id);
  await expect.poll(decisions.come, patience).toBe(1);
  listing.open();
  await expectCancelled(durable, id, decisions);
  expect(given.world.requests).toEqual(requests);
  expect(await outline(durable.database, id)).toEqual(steps);
  expect(given.world.leases.released).toBe(given.world.leases.acquired);
});

/** Hold the next run that has registered before it looks at anything. */
function holdingBegin() {
  const held = gate();
  const library = launchedLibrary();
  const check = library.checkIfCanceled.bind(library);
  const spy = vi.spyOn(library, "checkIfCanceled").mockImplementationOnce(async (...asked) => {
    await held.pass();
    return check(...asked);
  });
  onTestFinished(() => {
    held.open();
    spy.mockRestore();
  });
  return held;
}

durableTest(
  "a run that is cancelled before it begins asks nobody for anything, also when the library is made to take it up again",
  async ({ durable }) => {
    const given = serverOf();
    const { ask, resolution } = asking(durable.database);
    const begins = holdingBegin();
    const id = await start(durable, given);
    await expect.poll(begins.come, patience).toBe(1);
    await ask(id);
    expect(await resolution(id)).toBe("confirmed");
    begins.open();
    await expect(durable.runs().result(id)).rejects.toThrow("cancelled");
    await expect.poll(() => durable.runs().isUnderWay(id), patience).toBe(false);
    await DBOS.resumeWorkflow(id);
    await expect.poll(() => statusOf(durable.database, id), patience).toBe("ERROR");
    expect(given.world.requests).toEqual([]);
    expect(await outline(durable.database, id)).toEqual([]);
  },
);

/** What ends the wait of a run that found the request itself, while no pass comes to it. */
const ends = [
  { until: "that is decided", status: "CANCELLED", resolved: "confirmed", end: undefined },
  {
    until: "the library cancels it",
    status: "CANCELLED",
    resolved: "lost",
    end: (id: string) => DBOS.cancelWorkflow(id),
  },
  {
    until: "its time is over",
    status: "ERROR",
    resolved: "lost",
    end: () => {
      runsTime.skip(600_000);
    },
  },
];

durableTest.for(ends)(
  "a run that finds the request itself as it begins waits until $until",
  async ({ status, resolved, end }, { durable }) => {
    onTestFinished(runsTime.reset);
    const given = serverOf();
    const { ask, resolution } = asking(durable.database);
    const passes = holdingPasses();
    await expect.poll(passes.come, patience).toBe(1);
    const begins = holdingBegin();
    const id = await start(durable, given);
    await expect.poll(begins.come, patience).toBe(1);
    await ask(id);
    begins.open();
    await expectNeighbourWhileHeld(durable, id);
    await end?.(id);
    if (!end) {
      passes.open();
    }
    await expect.poll(() => durable.runs().isUnderWay(id), patience).toBe(false);
    expect(await statusOf(durable.database, id)).toBe(status);
    passes.open();
    expect(await resolution(id)).toBe(resolved);
    expect(given.world.requests).toEqual([]);
    expect(await outline(durable.database, id)).toEqual([]);
  },
);

durableTest("a call finds the request itself before the host has come to it", async ({ durable }) => {
  const stored = await hostedDatabase();
  const listing = gate();
  const { world } = serverOf();
  let lists = 0;
  world.answer("a", async () => {
    await (++lists === 2 && listing.pass());
    return [toolOf("a/one")];
  });
  const files = scriptOf("jobs/root", "return tools.first({}).catch(() => ({}));", { first: "a/one" });
  const run = await admitted(stored, await repository(files), { identity: world.connections.identity });
  await startHere(durable, run, { revisions: stored.revisions, connections: world.connections });
  await expect.poll(listing.come, patience).toBe(1);
  const passes = holdingPasses();
  await expect.poll(passes.come, patience).toBe(1);
  const { ask, resolution } = asking(durable.database);
  await ask(run.id);
  listing.open();
  await expectNeighbourWhileHeld(durable, run.id);
  passes.open();
  expect(await resolution(run.id)).toBe("confirmed");
  await expect(durable.runs().result(run.id)).rejects.toThrow("cancelled");
  expect(world.requests).toEqual([list, list]);
  expect(await outline(durable.database, run.id)).toEqual(opened);
});

const answered = [...opened, "4 5:5:0/0:result"];

/** Sets two values in a state of its own, and would end as a success whatever comes of that. */
const settingTwice = scriptOf(
  "jobs/root",
  `for (const key of ["one", "two"]) {
    await tools.set({ key, value: key }).catch(() => undefined);
  }
  return {};`,
  { set: ["kv/set", "with: { namespace: notes }"] },
);

durableTest.for([
  { when: "as it is discovered", held: 0, steps: opened, path: "0/0" },
  { when: "after a private operation", held: 5, steps: [...answered, "5 5:5:0/1:call"], path: "0/1" },
])(
  "a test run that is asked to be cancelled $when makes no other, and what it has saved stays readable",
  async ({ held, steps, path }, { durable }) => {
    const { database } = durable;
    const stored = await hostedDatabase();
    const run = await admitted(stored, await repository(settingTwice), { test: { live: ["kv/set"] } });
    const { ask } = asking(database);
    const turn = holdingStep(run.id, held);
    await startHere(durable, run, { revisions: stored.revisions });
    await expect.poll(turn.come, patience).toBe(1);
    const decisions = holdingDecisions();
    await ask(run.id);
    await expect.poll(decisions.come, patience).toBe(1);
    turn.open();
    await expect.poll(() => outline(database, run.id), patience).toEqual(steps);
    await expectCancelled(durable, run.id, decisions);
    expect(await outline(database, run.id)).toEqual(steps);
    // The next attempt goes through all of it, and a request that is decided keeps it from no mark.
    await DBOS.resumeWorkflow(run.id);
    await expect.poll(() => statusOf(database, run.id), patience).toBe("ERROR");
    await expect(durable.runs().result(run.id)).rejects.toThrow("run_interrupted");
    const mark = { reason: "unanswered_call", position: steps.length - 1, path, count: 1 };
    expect(await interruptions(database, run.id)).toEqual([mark]);
  },
);

/** How a tool ends that goes on whatever its signal says. */
type Ending = (tool: PromiseWithResolvers<undefined>) => void;

const answers: Ending = ({ resolve }) => {
  resolve(undefined);
};
const rejects: Ending = ({ reject }) => {
  reject(new Error("late"));
};

/** A run whose one tool goes on until it is released, and that then would go on to another call. */
async function ignoring(durable: DurableWorker, end: Ending) {
  const { tool, waiting, aborted } = deafTool("a/one");
  const release = () => {
    waiting.forEach(end);
  };
  onTestFinished(release);
  const given = serverOf(tool);
  const disposals = events.filter(event => event === "disposed root").length;
  const id = await start(durable, given, async ({ call }) => ({
    first: await settled(call("a_one", {})),
    second: await settled(call("a_one", {})),
  }));
  await expect.poll(() => waiting, patience).toHaveLength(1);
  const disposed = () => events.filter(event => event === "disposed root").length - disposals;
  return { id, release, aborted, disposed, ...given };
}

/** The places of the queue that are taken in this process. */
const places = () => launchedLibrary().countRunningWorkflowsForQueue(runQueue);

/** The run was cancelled, and it did and stored nothing more than it had before. */
async function expectReleasedOnce(
  durable: DurableWorker,
  { id, world, disposed }: Awaited<ReturnType<typeof ignoring>>,
) {
  await expect.poll(() => durable.runs().isUnderWay(id), patience).toBe(false);
  expect(disposed()).toBe(1);
  expect(world.requests).toEqual([list, list, call]);
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
  expect(await outline(durable.database, id)).toEqual(opened);
  expect(await statusOf(durable.database, id)).toBe("CANCELLED");
  expect(await classified(durable, id)).toEqual({ status: "cancelled" });
}

durableTest.for([
  { how: "answers", end: answers },
  { how: "rejects", end: rejects },
])("a tool that ignores the cancellation and $how late is released once it ends", async ({ end }, { durable }) => {
  libraryTellsNothing();
  const rejections = unhandledRejections();
  const before = places();
  const thrown = events.length;
  const run = await ignoring(durable, end);
  const { id, release, aborted, disposed, world } = run;
  const { ask, resolution } = asking(durable.database);
  const commits = holdingDecidedCommits();
  await ask(id);
  await expect.poll(commits.come, patience).toBe(1);
  expect(aborted).toEqual([]);
  commits.open();
  // It is confirmed while the tool goes on, and only after that the tool is told to stop.
  expect(await resolution(id)).toBe("confirmed");
  await expect.poll(() => aborted, patience).toHaveLength(1);
  // The task hears of it at once. All else that the run holds is the tool's until that ends.
  await expect.poll(disposed, patience).toBe(1);
  expect(places()).toBe(before + 1);
  expect(world.leases).toEqual({ acquired: 2, released: 1 });
  await expectHealthyNeighbour(durable);
  expect(durable.runs().isUnderWay(id)).toBe(true);
  release();
  await expectReleasedOnce(durable, { ...run, disposed: () => disposed() - 1 });
  await expect.poll(places, patience).toBe(before);
  // That of the library itself would say nothing of who stopped the run.
  expect(events.slice(thrown).filter(event => event.startsWith("threw"))).toEqual([
    `threw ConfirmedCancellationError: Workflow ${id} has been cancelled`,
  ]);
  expect(rejections).toEqual([]);
});

durableTest(
  "a cancelled run whose tool outlasts a close is counted until then, and never goes on",
  async ({ durable }) => {
    const rejections = unhandledRejections();
    const run = await ignoring(durable, answers);
    const { id, release } = run;
    const { ask, resolution } = asking(durable.database);
    await ask(id);
    await resolution(id);
    const runs = durable.runs();
    expect(await runs.close(0)).toEqual({ status: "abandoned", count: 1 });
    expect(runs.isUnderWay(id)).toBe(true);
    await expect(durable.launch()).rejects.toThrow("already has durable runs open");
    release();
    await expect.poll(() => runs.isUnderWay(id), patience).toBe(false);
    await vi.waitFor(() => durable.launch(), patience);
    durable.runs().ready();
    await expectHealthyNeighbour(durable);
    await expectReleasedOnce(durable, { ...run, disposed: () => run.disposed() - 1 });
    expect(rejections).toEqual([]);
  },
);

durableTest(
  "a run that another execution took is cancelled all the same, and its old attempt ends",
  async ({ durable }) => {
    const rejections = unhandledRejections();
    const run = await ignoring(durable, rejects);
    const { ask, resolution } = asking(durable.database);
    await takeOver(durable.database, run.id);
    await ask(run.id);
    expect(await resolution(run.id)).toBe("confirmed");
    await expect.poll(() => run.aborted, patience).toHaveLength(1);
    run.release();
    await expectReleasedOnce(durable, run);
    expect(rejections).toEqual([]);
  },
);

/** What ends a run by the library alone, which says of neither that it was a person or the run's time. */
const byLibrary = {
  "the library cancels for its deadline": (database: string, id: string) =>
    change(database, id, "workflow_deadline_epoch_ms = 1"),
  "anybody cancels through the library": (_: string, id: string) => DBOS.cancelWorkflow(id),
};

durableTest.for(Object.entries(byLibrary))(
  "a run that %s is stopped for an unknown reason, also if somebody asks for that after",
  async ([, end], { durable }) => {
    const run = await ignoring(durable, answers);
    const { ask } = asking(durable.database);
    await end(durable.database, run.id);
    await expect.poll(() => statusOf(durable.database, run.id), patience).toBe("CANCELLED");
    expect(await ask(run.id)).toEqual({ kind: "ended" });
    await expect.poll(() => run.aborted, patience).toHaveLength(1);
    run.release();
    await expect(durable.runs().result(run.id)).rejects.toThrow("cancelled");
    expect(await classified(durable, run.id)).toEqual({ status: "failed", cause: "stopped_unknown" });
    expect(await outline(durable.database, run.id)).toEqual(opened);
  },
);

durableTest(
  "a request that the library's own cancellation comes before is lost, and still ends the attempt",
  async ({ durable }) => {
    const run = await ignoring(durable, answers);
    const { ask, resolution } = asking(durable.database);
    const decisions = holdingDecisions();
    await ask(run.id);
    await expect.poll(decisions.come, patience).toBe(1);
    await DBOS.cancelWorkflow(run.id);
    decisions.open();
    expect(await resolution(run.id)).toBe("lost");
    await expect.poll(() => run.aborted, patience).toHaveLength(1);
    run.release();
    await expect.poll(() => durable.runs().isUnderWay(run.id), patience).toBe(false);
    expect(await classified(durable, run.id)).toEqual({ status: "failed", cause: "stopped_unknown" });
  },
);

durableTest("a run that ends before its request is decided keeps its result", async ({ durable }) => {
  const given = serverOf();
  const { ask, resolution } = asking(durable.database);
  const ending = gate();
  const id = await start(durable, given, async () => {
    await ending.pass();
    return { ended: true };
  });
  await expect.poll(ending.come, patience).toBe(1);
  const decisions = holdingDecisions();
  await ask(id);
  await expect.poll(decisions.come, patience).toBe(1);
  ending.open();
  await expect(outputOfRun(durable, id)).resolves.toEqual({ ended: true });
  decisions.open();
  expect(await resolution(id)).toBe("lost");
  expect(await classified(durable, id)).toEqual({ status: "succeeded" });
});
