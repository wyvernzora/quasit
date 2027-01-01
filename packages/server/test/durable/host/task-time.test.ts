import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { expect, onTestFinished, vi } from "vitest";

import type { HostTool } from "@quasit/core";

import { runsTime } from "../../support/durable/clock.ts";
import { savedBody } from "../../support/durable/forged.ts";
import { taskOf, toolOf } from "../../support/durable/graph.ts";
import { outline } from "../../support/durable/hosted.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { outputOfRun, type Server, settled, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { events, type Handler } from "../../support/durable/world.ts";

const childMs = 60_000;
/** Far more than the child has, and far less than its run. */
const longMs = 120_000;
const list = "list desk.sentinel sentinel-1";

/** Calls the child, whatever that ends with, and then a tool of its own. */
const root: Handler = async ({ call }) => ({
  child: await settled(call("child", {})),
  own: await call("own_read", {}),
});

/** What a call of the child meets on its way out, by name, each time it does. */
type Passing = (what: string) => void;

/**
 * A run whose child makes one call by `alias`. `passing` hears of what that call meets, and of nothing before it. The
 * root goes on once the child has ended.
 */
async function childCalling(durable: DurableWorker, alias: string, timeoutMs: number, passing: Passing) {
  const world = scripted({ desk: [] });
  let isCalling = false;
  const pass = (what: string) => {
    if (isCalling) {
      passing(what);
    }
  };
  world.answer("desk", () => {
    pass("list");
    return Promise.resolve([toolOf("desk/first")]);
  });
  const read = vi.fn<HostTool["execute"]>(() => Promise.resolve({ from: "own/read" }));
  const server: Server = {
    connections: {
      identity: world.connections.identity,
      acquire: () => {
        const lease = world.connections.acquire();
        pass("acquire");
        return lease;
      },
    },
    tools: [toolOf("own/read", { execute: read })],
    policy: () => {
      pass("policy");
      return true;
    },
    checkOwner: () => {
      pass("checkOwner");
      return Promise.resolve();
    },
  };
  const child: Handler = async ({ call }) => {
    isCalling = true;
    try {
      return await call(alias, {});
    } finally {
      isCalling = false;
    }
  };
  const tasks = [
    taskOf("root", ["child", "own/read"]),
    taskOf("child", ["desk/first", "own/read"], { limits: { timeoutMs } }),
  ];
  const id = await startSourced(durable, server, tasks, { handlers: { root, child } });
  const output = await outputOfRun(durable, id);
  expect(world.leases.released).toBe(world.leases.acquired);
  // The first list is that of the run itself.
  return { id, output, requests: world.requests.slice(1), read };
}

const wentOn = { child: { refused: "without a reason" }, own: { from: "own/read" } };

durableTest.for([
  { alias: "own_read", during: "checkOwner", nth: 1, requests: [] },
  { alias: "own_read", during: "policy", nth: 1, requests: [] },
  { alias: "desk_first", during: "checkOwner", nth: 1, requests: [] },
  { alias: "desk_first", during: "policy", nth: 1, requests: [] },
  { alias: "desk_first", during: "acquire", nth: 1, requests: [] },
  { alias: "desk_first", during: "list", nth: 1, requests: [list] },
  { alias: "desk_first", during: "checkOwner", nth: 2, requests: [list] },
  { alias: "desk_first", during: "policy", nth: 2, requests: [list] },
])(
  "a child whose time ends during $during number $nth sends nothing more by $alias, and its run goes on",
  async ({ alias, during, nth, requests }, { durable }) => {
    onTestFinished(runsTime.reset);
    let met = 0;
    const run = await childCalling(durable, alias, childMs, what => {
      if (what === during && ++met === nth) {
        // No timer is called for it.
        runsTime.block(longMs);
      }
    });
    expect(met).toBeGreaterThanOrEqual(nth);
    expect(run.output).toEqual(wentOn);
    expect(run.requests).toEqual(requests);
    // That of the root alone.
    expect(run.read).toHaveBeenCalledOnce();
    const result = await savedBody({ id: run.id, step: 6, head: { kind: "result", path: "0/0/0" } });
    expect(result).toMatchObject({ status: "failed", error: "timeout" });
  },
);

durableTest("a child sends nothing after its end while the process was too busy to tell it", async ({ durable }) => {
  const timeoutMs = 2000;
  let asked = 0;
  const run = await childCalling(durable, "desk_first", timeoutMs, what => {
    if (what === "policy" && ++asked === 2) {
      const until = performance.now() + timeoutMs;
      while (performance.now() < until) {
        // As a task that computes would, this keeps every timer waiting.
      }
    }
  });
  expect(asked).toBe(2);
  expect(run.output).toEqual(wentOn);
  expect(run.requests).toEqual([list]);
});

/** Have the library take so long to store each step of this kind and path. */
function storingSlowly(place: string, ms: number) {
  const database = DBOSExecutor.globalInstance?.systemDatabase;
  if (!database) {
    throw new Error("The library is not launched");
  }
  const store = database.recordOperationResult.bind(database);
  const spy = vi.spyOn(database, "recordOperationResult").mockImplementation(async (...step) => {
    await store(...step);
    if (step[2].includes(place)) {
      runsTime.block(ms);
    }
  });
  onTestFinished(() => {
    spy.mockRestore();
  });
}

durableTest("a run's root has the run's time, however far the clock was set back before", async ({ durable }) => {
  onTestFinished(runsTime.reset);
  runsTime.setWall(-600_000);
  storingSlowly(":0:open:", childMs);
  const left: number[] = [];
  const spending: Handler = ({ limits }) => {
    left.push(limits.timeoutMs);
    return Promise.resolve({});
  };
  const server = { ...scripted({}), tools: [], policy: () => true, checkOwner: () => Promise.resolve() };
  const limits = { timeoutMs: longMs };
  const id = await startSourced(durable, server, [taskOf("root", [])], { limits, handlers: { root: spending } });
  await outputOfRun(durable, id);
  const { at, deadlineAt } = await savedBody({ id, step: 2, head: { kind: "enter", path: "0" } });
  // It is recorded by the time of the claim, which is far ahead here, so its own limit is what bounds it.
  expect(deadlineAt).toBe(at + longMs);
  expect(left).toHaveLength(1);
  expect(left[0]).toBeLessThanOrEqual(longMs - childMs);
});

const childSteps = ["3 5:5:0/0:open", "4 5:5:0/0:enter", "5 5:5:0/0:close"];

durableTest(
  "a child whose time ends while its entry is stored never starts, and its run goes on",
  async ({ durable }) => {
    const { database } = durable;
    onTestFinished(runsTime.reset);
    storingSlowly(":0/0:enter:", longMs);
    const before = events.length;
    const { id, output } = await childCalling(durable, "own_read", childMs, () => undefined);
    expect(output).toEqual(wentOn);
    // Whatever driver was opened is disposed of.
    expect(events.slice(before).filter(event => event.startsWith("disposed "))).toEqual(["disposed root"]);
    expect((await outline(database, id)).slice(3, 6)).toEqual(childSteps);
    const close = await savedBody({ id, step: 5, head: { kind: "close", path: "0/0" } });
    expect(close).toMatchObject({ status: "failed", error: "timeout" });
  },
);

durableTest("a child's time is what its entry says, however long that took to be stored", async ({ durable }) => {
  onTestFinished(runsTime.reset);
  storingSlowly(":0/0:enter:", childMs / 2);
  const left: number[] = [];
  const child: Handler = ({ limits }) => {
    left.push(limits.timeoutMs, runsTime.source.now());
    return Promise.resolve({});
  };
  const server = { ...scripted({}), tools: [], policy: () => true, checkOwner: () => Promise.resolve() };
  const tasks = [taskOf("root", ["child"]), taskOf("child", [], { limits: { timeoutMs: childMs } })];
  const id = await startSourced(durable, server, tasks, { handlers: { child } });
  await outputOfRun(durable, id);
  const { at, deadlineAt } = await savedBody({ id, step: 4, head: { kind: "enter", path: "0/0" } });
  const [leftMs = NaN, ranAt = NaN] = left;
  expect(deadlineAt).toBe(at + childMs);
  // The two readings are of clocks that round apart.
  expect(Math.abs(deadlineAt - ranAt - leftMs)).toBeLessThan(500);
  expect(leftMs).toBeLessThanOrEqual(childMs / 2);
});
