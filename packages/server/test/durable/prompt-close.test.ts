import { setImmediate } from "node:timers/promises";

import { DBOS } from "@dbos-inc/dbos-sdk";
import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { expect, onTestFinished, vi } from "vitest";

import type { HostTool } from "@quasit/core";

import { engineEpoch, runQueue } from "../../dist/durable/library.js";
import { runWorkflowName } from "../../dist/durable/workflow.js";
import { runsTime } from "../support/durable/clock.ts";
import {
  cutOff,
  longGraceMs,
  promptly,
  shortGraceMs,
  shutDowns,
  unhandledRejections,
} from "../support/durable/closing.ts";
import { marking } from "../support/durable/evaluated.ts";
import { taskOf, toolOf } from "../support/durable/graph.ts";
import { statusOf } from "../support/durable/hosted.ts";
import { beforeStoring, gate } from "../support/durable/library.ts";
import { interruptions, storedRun, storedSteps } from "../support/durable/recorded.ts";
import { type Scripted, scripted } from "../support/durable/scripted.ts";
import { outputOfRun, startSourced } from "../support/durable/sourced.ts";
import { durableTest } from "../support/durable/test.ts";
import type { DurableWorker } from "../support/durable/worker.ts";
import { events } from "../support/durable/world.ts";

const patience = { timeout: 10_000 };

const serverOf = ({ connections }: Scripted) => ({
  connections,
  tools: [],
  policy: () => true,
  checkOwner: () => Promise.resolve(),
});

async function relaunch(durable: DurableWorker) {
  await durable.launch();
  durable.runs().ready();
}

/** A run whose next attempt ends as interrupted, since it was closed in its only call. */
async function closedInCall(durable: DurableWorker) {
  const execute: HostTool["execute"] = (_, signal) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        reject(new Error("stopped"));
      });
    });
  const world = scripted({ a: [toolOf("a/one", { execute })] });
  const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])]);
  await expect.poll(() => storedSteps(durable.database, id), patience).toHaveLength(4);
  await promptly(durable.runs().close(shortGraceMs));
  return id;
}

/** Keep the next statement that marks a run from being sent, until it is let go. */
function holdMark() {
  const { send } = marking;
  const gate = Promise.withResolvers<undefined>();
  const asked = Promise.withResolvers<undefined>();
  marking.send = async statement => {
    marking.send = send;
    asked.resolve(undefined);
    await gate.promise;
    return statement();
  };
  onTestFinished(() => {
    marking.send = send;
  });
  return { asked: asked.promise, letGo: gate.resolve };
}

durableTest("a close waits for a mark that was sent, which the next launch ends the run by", async ({ durable }) => {
  const id = await closedInCall(durable);
  const saved = await storedSteps(durable.database, id);
  const mark = holdMark();
  await relaunch(durable);
  await mark.asked;
  const shutDown = shutDowns();
  const thrown = events.length;
  const closed = durable.runs().close(longGraceMs);
  await setImmediate();
  expect(shutDown).not.toHaveBeenCalled();
  mark.letGo(undefined);
  await promptly(closed);
  expect(events.slice(thrown)).toEqual([]);
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  expect(await interruptions(durable.database, id)).toEqual([
    { reason: "unanswered_call", position: 3, path: "0/0", count: 1 },
  ]);
  await relaunch(durable);
  await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
  expect(await interruptions(durable.database, id)).toHaveLength(1);
  expect(await storedSteps(durable.database, id)).toEqual(saved);
});

/** A source that answers its first list only when the test says. */
function lateSource() {
  const world = scripted({ a: [] });
  const late = Promise.withResolvers<HostTool[]>();
  world.answer("a", () => late.promise);
  return { world, late };
}

durableTest("a close waits for a source that is still listing, and stores nothing of it", async ({ durable }) => {
  const { world, late } = lateSource();
  const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])]);
  await expect.poll(() => world.requests, patience).toHaveLength(1);
  const shutDown = shutDowns();
  const closed = durable.runs().close(longGraceMs);
  await setImmediate();
  expect(shutDown).not.toHaveBeenCalled();
  expect(world.leases).toEqual({ acquired: 1, released: 0 });
  late.resolve([]);
  await promptly(closed);
  expect(world.leases).toEqual({ acquired: 1, released: 1 });
  expect(await storedSteps(durable.database, id)).toEqual([]);
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  world.answer("a", [toolOf("a/one")]);
  await relaunch(durable);
  expect(await outputOfRun(durable, id)).toEqual({ a_one: { from: "a/one", input: {} } });
});

durableTest("a run whose discovery is being stored as a close begins goes on in the grace", async ({ durable }) => {
  const discovery = gate();
  beforeStoring("recordOperationResult", step => (step === 0 ? discovery.pass() : Promise.resolve()));
  const world = scripted({ a: [toolOf("a/one")] });
  const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])]);
  await expect.poll(discovery.come, patience).toBe(1);
  const closed = durable.runs().close(longGraceMs);
  discovery.open();
  expect(await promptly(closed)).toEqual({ status: "stopped" });
  expect(await statusOf(durable.database, id)).toBe("SUCCESS");
  await relaunch(durable);
});

/** Keep what is sealed next from being so until the gate opens. */
function holdSealing() {
  const sealing = gate();
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  const spy = vi.spyOn(crypto.subtle, "encrypt").mockImplementationOnce(async (...given) => {
    await sealing.pass();
    return encrypt(...given);
  });
  onTestFinished(() => {
    spy.mockRestore();
  });
  return sealing;
}

durableTest(
  "a run whose discovery is sealed only after the cutoff begins anew at the next launch",
  async ({ durable }) => {
    const { world, late } = lateSource();
    const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])]);
    await expect.poll(() => world.requests, patience).toHaveLength(1);
    const sealing = holdSealing();
    late.resolve([toolOf("a/one")]);
    await expect.poll(sealing.come, patience).toBe(1);
    const { closed } = await cutOff(durable.runs());
    sealing.open();
    expect(await closed).toEqual({ status: "stopped" });
    expect(await storedSteps(durable.database, id)).toEqual([]);
    expect(await statusOf(durable.database, id)).toBe("PENDING");
    await relaunch(durable);
    expect(await outputOfRun(durable, id)).toEqual({ a_one: { from: "a/one", input: {} } });
  },
);

durableTest("a close waits for the late source of a failed run, which then ends", async ({ durable }) => {
  const { world, late } = lateSource();
  const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])]);
  await expect.poll(() => world.requests, patience).toHaveLength(1);
  onTestFinished(runsTime.reset);
  runsTime.skip(30_000);
  // The listing, and the root's open and close.
  await expect.poll(() => storedSteps(durable.database, id), patience).toHaveLength(3);
  const saved = await storedSteps(durable.database, id);
  const shutDown = shutDowns();
  const closed = durable.runs().close(longGraceMs);
  await setImmediate();
  expect(shutDown).not.toHaveBeenCalled();
  late.resolve([]);
  await promptly(closed);
  expect(world.leases).toEqual({ acquired: 1, released: 1 });
  expect(await statusOf(durable.database, id)).toBe("ERROR");
  await relaunch(durable);
  await expect(durable.runs().result(id)).rejects.toThrow("unavailable");
  expect(await storedSteps(durable.database, id)).toEqual(saved);
  expect(world.requests).toHaveLength(1);
});

/** Watch the library stop what takes runs off its queue. */
function receiversStopped() {
  const library = DBOSExecutor.globalInstance;
  if (!library) {
    throw new Error("The library is not launched");
  }
  const stopped = vi.fn();
  const stop = library.deactivateEventReceivers.bind(library);
  library.deactivateEventReceivers = async () => {
    await stop();
    stopped();
  };
  return stopped;
}

durableTest("a close from inside a run takes nothing off the queue while it waits", async ({ durable }) => {
  const gate = Promise.withResolvers<undefined>();
  const shutDown = shutDowns();
  let closed: Promise<unknown> | undefined;
  const stopped = receiversStopped();
  const execute: HostTool["execute"] = async () => {
    closed = durable.runs().close(longGraceMs);
    await gate.promise;
    return {};
  };
  const world = scripted({ a: [toolOf("a/one", { execute })] });
  const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])]);
  await expect.poll(() => stopped.mock.calls, patience).toHaveLength(1);
  expect(shutDown).not.toHaveBeenCalled();
  const queued = { workflowName: runWorkflowName, workflowID: "queued", queueName: runQueue, appVersion: engineEpoch };
  await DBOS.enqueueWorkflowWithOptions(queued, "queued");
  gate.resolve(undefined);
  await promptly(closed ?? Promise.reject(new Error("The tool was not called")));
  expect(await storedRun(durable.database, "queued")).toMatchObject({ status: "ENQUEUED", recovery_attempts: "0" });
  await relaunch(durable);
  await durable.runs().result("queued");
  expect(await outputOfRun(durable, id)).toEqual({ a_one: {} });
});

durableTest("a close shuts the library down also when its queue cannot be stopped before", async ({ durable }) => {
  const stop = DBOS.deactivateEventReceivers.bind(DBOS);
  // No spy, which would handle the rejection itself.
  DBOS.deactivateEventReceivers = () => Promise.reject(new Error("The queue goes on"));
  onTestFinished(() => {
    DBOS.deactivateEventReceivers = stop;
  });
  const unhandled = unhandledRejections();
  const shutDown = shutDowns();
  await promptly(durable.runs().close(longGraceMs));
  expect(shutDown).toHaveBeenCalledOnce();
  expect(unhandled).toEqual([]);
  await relaunch(durable);
});
