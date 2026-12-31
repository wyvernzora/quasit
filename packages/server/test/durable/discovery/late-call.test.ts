import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, onTestFinished } from "vitest";

import { toolPolicy } from "../../../dist/engine/tools/policy.js";
import { runsTime } from "../../support/durable/clock.ts";
import { toolOf } from "../../support/durable/graph.ts";
import { admitted, hostedDatabase, outline, patience, scriptOf, statusOf } from "../../support/durable/hosted.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { startHere } from "../../support/durable/started-here.ts";
import { durableTest } from "../../support/durable/test.ts";
import { logged } from "../../support/durable/traces.ts";
import { repository } from "../../support/ref-workspace.js";

// A task that catches what its call fails with, which must not keep its run going.
const body = "try { return await tools.first({}); } catch { return {}; }";
const list = "list desk.sentinel sentinel-1";

const called = ["0 4", "1 4:4:0:open", "2 4:4:0:enter", "3 4:4:0/0:call"];

/** What the run's time ends in: the policy as it is asked for time `asked`, or the source as it lists for time `listed`. */
durableTest.for([
  { when: "the policy is asked for what its sources listed", asked: 1, requests: [list], steps: ["0 4"] },
  { when: "the policy fails at what its sources listed", asked: 1, isBroken: true, requests: [list], steps: ["0 4"] },
  { when: "the policy is asked before the source of a call", asked: 2, requests: [list], steps: called },
  { when: "the policy refuses a call", asked: 2, isRefused: true, requests: [list], steps: called },
  { when: "the source of a call lists", listed: 2, requests: [list, list], steps: called },
  { when: "the source of a call fails", listed: 2, isRefused: true, requests: [list, list], steps: called },
  { when: "the policy is asked for the last time", asked: 3, requests: [list, list], steps: called },
])("a run whose time ends as $when ends as that, without the call", async (given, { durable }) => {
  const { asked: lastAsked, listed: lastListed, isRefused = false, isBroken = false, requests, steps } = given;
  onTestFinished(runsTime.reset);
  const stored = await hostedDatabase();
  const world = scripted({ desk: [] });
  const { connections } = world;
  const passing = (isLast: boolean) => {
    if (isLast) {
      runsTime.block(600_000);
      if (isBroken) {
        throw new Error("the policy is broken");
      }
    }
    return isLast && isRefused;
  };
  world.answer("desk", () =>
    passing(world.requests.length === lastListed)
      ? Promise.reject(new Error("away"))
      : Promise.resolve([toolOf("desk/first")]),
  );
  let asked = 0;
  const policy: typeof toolPolicy = (...edge) => !passing(++asked === lastAsked) && toolPolicy(...edge);
  const files = scriptOf("jobs/root", body, { first: "desk/first" });
  const run = await admitted(stored, await repository(files), { identity: connections.identity });
  const log = await logged(async () => {
    await startHere(durable, run, { revisions: stored.revisions, connections, policy });
    await expect.poll(() => statusOf(durable.database, run.id), patience).toBe("ERROR");
    await expect(durable.runs().result(run.id)).rejects.toThrow("timeout");
  });
  expect(log).not.toContain(run.id);
  expect(world.requests).toEqual(requests);
  expect(world.leases.released).toBe(world.leases.acquired);
  // What the task records before the timer of a busy process has its turn can still come after these.
  expect((await outline(durable.database, run.id)).slice(0, called.length)).toEqual(steps);
  const [first] = (await DBOS.listWorkflowSteps(run.id)) ?? [];
  expect(first?.error?.message).toBe(steps.length === 1 ? "timeout" : undefined);
});

durableTest("a policy that closes the runs as it is asked for a call sends nothing for it", async ({ durable }) => {
  const stored = await hostedDatabase();
  const world = scripted({ desk: [toolOf("desk/first")] });
  const { connections } = world;
  let asked = 0;
  let closed: Promise<unknown> | undefined;
  const policy: typeof toolPolicy = (...edge) => {
    // The first time is as the sources are asked for the run.
    if (++asked === 2) {
      closed = durable.runs().close(0);
    }
    return toolPolicy(...edge);
  };
  const files = scriptOf("jobs/root", body, { first: "desk/first" });
  const run = await admitted(stored, await repository(files), { identity: connections.identity });
  await startHere(durable, run, { revisions: stored.revisions, connections, policy });
  await expect.poll(() => asked, patience).toBe(2);
  await closed;
  expect(world.leases).toEqual({ acquired: 1, released: 1 });
  expect(world.requests).toEqual([list]);
  expect(await outline(durable.database, run.id)).toEqual(called);
  expect(await statusOf(durable.database, run.id)).toBe("PENDING");
  await durable.launch();
  await durable.runs().cancel(run.id);
  durable.runs().ready();
});
