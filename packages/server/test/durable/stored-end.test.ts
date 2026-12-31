import { setImmediate } from "node:timers/promises";

import { expect, onTestFinished } from "vitest";

import type { HostTool, Invocation } from "@quasit/core";

import { runsTime } from "../support/durable/clock.ts";
import { longGraceMs, promptly, shutDowns } from "../support/durable/closing.ts";
import { taskOf, toolOf } from "../support/durable/graph.ts";
import { outline, patience, statusOf } from "../support/durable/hosted.ts";
import { beforeStoring, gate } from "../support/durable/library.ts";
import { scripted } from "../support/durable/scripted.ts";
import { outputOfRun, startSourced } from "../support/durable/sourced.ts";
import { durableTest } from "../support/durable/test.ts";
import type { DurableWorker } from "../support/durable/worker.ts";
import { events, type Handler } from "../support/durable/world.ts";
import { asAdmin } from "../support/store/admin.ts";

const refused = "This process already has durable runs open";

/** A tool that answers once the gate is open, or fails when it is stopped. */
function gatedTool(name: string) {
  const answers = gate();
  const execute: HostTool["execute"] = (_, signal) =>
    new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => {
        reject(new Error("stopped"));
      });
      void answers.pass().then(() => {
        resolve({});
      });
    });
  return { answers, tool: toolOf(name, { execute }) };
}

/** Start a run of a task that calls these tools at once, of which the first has a gate, once that was called. */
async function calling(durable: DurableWorker, ...others: string[]) {
  const { answers, tool } = gatedTool("a/one");
  const { connections } = scripted({ a: [tool, ...others.map(name => toolOf(name))] });
  const server = { connections, tools: [], policy: () => true, checkOwner: () => Promise.resolve() };
  const begun = Promise.withResolvers<Invocation>();
  const root: Handler = async invocation => {
    begun.resolve(invocation);
    const { call, tools } = invocation;
    await Promise.all(tools.map(({ name }) => call(name, {})));
    return { answered: true };
  };
  const id = await startSourced(durable, server, [taskOf("root", ["a/one", ...others])], { handlers: { root } });
  await expect.poll(answers.come, patience).toBe(1);
  return { id, answers, invocation: await begun.promise };
}

const giveAway = (durable: DurableWorker, id: string) =>
  asAdmin("UPDATE dbos.workflow_status SET owner_xid = 'another' WHERE workflow_uuid = $1", durable.database, [id]);

/** Resolves once this many bodies have thrown since the function was called. */
function thrown() {
  const before = events.length;
  const throws = () => events.slice(before).filter(event => event.startsWith("threw"));
  return () => expect.poll(throws, patience).toHaveLength(1);
}

/** Begin a close with a long grace, and see it wait. */
async function closeThatWaits(durable: DurableWorker) {
  const shutDown = shutDowns();
  const closed = durable.runs().close(longGraceMs);
  await setImmediate();
  await setImmediate();
  expect(shutDown).not.toHaveBeenCalled();
  await expect(durable.launch()).rejects.toThrow(refused);
  return { closed };
}

async function relaunch(durable: DurableWorker) {
  await durable.launch();
  durable.runs().ready();
}

/** Launch again, with nothing left of a run that is no longer this process's. */
async function relaunchWithout(durable: DurableWorker, id: string) {
  await durable.launch();
  await durable.runs().cancel(id);
  durable.runs().ready();
}

/** The open of the second call, which is stored as the first call executes. */
const siblingStep = 5;

durableTest.for([
  { how: "lost its run", isLost: true },
  { how: "failed", isLost: false },
])("a close waits for the step that an attempt was storing when it $how", async ({ isLost }, { durable }) => {
  const sibling = gate();
  beforeStoring("recordOperationResult", async step => {
    if (step === siblingStep) {
      await sibling.pass();
    }
    if (step === siblingStep - 1 && !isLost) {
      throw new Error("the database is broken");
    }
  });
  const hasThrown = thrown();
  const { id, answers } = await calling(durable, "a/two");
  await expect.poll(sibling.come, patience).toBe(1);
  if (isLost) {
    await giveAway(durable, id);
  }
  answers.open();
  await hasThrown();
  const { closed } = await closeThatWaits(durable);
  sibling.open();
  expect(await promptly(closed)).toEqual({ status: "stopped" });
  await relaunchWithout(durable, id);
});

/** Let the time of the runs be over, at which the call that this run is in is cut off. */
function endTime(invocation: Invocation) {
  onTestFinished(runsTime.reset);
  runsTime.block(600_000);
  // No timer is called for what was blocked, but this looks at the time.
  expect(() => {
    invocation.emit({ type: "progress", text: "on" });
  }).toThrow("timed out");
}

durableTest(
  "a close waits until it is stored that a run is out of time, which its steps say already",
  async ({ durable }) => {
    const end = gate();
    beforeStoring("recordWorkflowError", end.pass);
    const { id, invocation } = await calling(durable);
    endTime(invocation);
    await expect.poll(end.come, patience).toBe(1);
    const { closed } = await closeThatWaits(durable);
    end.open();
    expect(await promptly(closed)).toEqual({ status: "stopped" });
    expect(await statusOf(durable.database, id)).toBe("ERROR");
    expect(await outline(durable.database, id)).toHaveLength(6);
    await relaunch(durable);
    await expect(durable.runs().result(id)).rejects.toThrow("timeout");
  },
);

durableTest("a close waits until the ends of all runs that have returned are stored", async ({ durable }) => {
  const ends = gate();
  beforeStoring("recordWorkflowOutput", ends.pass);
  const runs = [];
  // More than the library has sessions.
  for (let index = 0; index < 10; index++) {
    runs.push(await calling(durable));
  }
  for (const { answers } of runs) {
    answers.open();
  }
  await expect.poll(ends.come, patience).toBe(10);
  const { closed } = await closeThatWaits(durable);
  ends.open();
  expect(await promptly(closed)).toEqual({ status: "stopped" });
  const statuses = await Promise.all(runs.map(({ id }) => statusOf(durable.database, id)));
  expect(statuses).toEqual(runs.map(() => "SUCCESS"));
  await relaunch(durable);
  expect(await outputOfRun(durable, String(runs[0]?.id))).toEqual({ answered: true });
});

durableTest(
  "an end that is not stored within the grace holds the process until the library is done with it",
  async ({ durable }) => {
    const end = gate();
    beforeStoring("recordWorkflowError", end.pass);
    const { id, invocation } = await calling(durable);
    endTime(invocation);
    await expect.poll(end.come, patience).toBe(1);
    expect(await promptly(durable.runs().close(50))).toEqual({ status: "abandoned", count: 1 });
    await expect(durable.launch()).rejects.toThrow(refused);
    end.open();
    await expect.poll(() => durable.launch().then(() => "launched", String), patience).toBe("launched");
    // The database was let go of before, so the next launch ends the run once more, by its steps.
    durable.runs().ready();
    await expect(durable.runs().result(id)).rejects.toThrow("timeout");
  },
);

durableTest("a run that another execution owns costs a close no grace", async ({ durable }) => {
  const hasThrown = thrown();
  const { id, answers } = await calling(durable);
  await giveAway(durable, id);
  answers.open();
  await hasThrown();
  expect(await promptly(durable.runs().close(longGraceMs))).toEqual({ status: "stopped" });
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  await relaunchWithout(durable, id);
});

durableTest("a run found to be another execution's as its end is stored costs a close no more", async ({ durable }) => {
  const end = gate();
  beforeStoring("recordWorkflowOutput", end.pass);
  const { id, answers } = await calling(durable);
  answers.open();
  await expect.poll(end.come, patience).toBe(1);
  await giveAway(durable, id);
  const { closed } = await closeThatWaits(durable);
  end.open();
  expect(await promptly(closed)).toEqual({ status: "stopped" });
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  await relaunchWithout(durable, id);
});
