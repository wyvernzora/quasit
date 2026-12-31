import { expect, onTestFinished, vi } from "vitest";

import type { HostTool } from "@quasit/core";

import { runsTime } from "../../support/durable/clock.ts";
import { savedBody } from "../../support/durable/forged.ts";
import { taskOf, toolOf } from "../../support/durable/graph.ts";
import { storedSteps } from "../../support/durable/recorded.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { outputOfRun, type Server, settled, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { events, type Handler } from "../../support/durable/world.ts";

const childMs = 60_000;
const patience = { timeout: 10_000 };

const root: Handler = async ({ call }) => ({
  child: await settled(call("child", {})),
  own: await call("own_read", {}),
});

/**
 * A run that is closed once its child has the answer to a first call, and is taken up `awayMs` later. The child then
 * makes a second call, by `alias`. `passing` hears of each time that the policy is asked for that.
 */
async function takenUp(durable: DurableWorker, alias: string, awayMs: number, passing: () => void) {
  onTestFinished(runsTime.reset);
  const world = scripted({ desk: [toolOf("desk/first")] });
  const read = vi.fn<HostTool["execute"]>(() => Promise.resolve({ from: "own/read" }));
  const seen = { isHeld: true, isCalling: false };
  const server: Server = {
    connections: world.connections,
    tools: [toolOf("own/read", { execute: read })],
    policy: () => {
      if (seen.isCalling) {
        passing();
      }
      return true;
    },
    checkOwner: () => Promise.resolve(),
  };
  const child: Handler = async ({ call, signal }) => {
    await call("own_read", {});
    if (seen.isHeld) {
      return new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          reject(new Error("stopped"));
        });
      });
    }
    seen.isCalling = true;
    try {
      return await call(alias, {});
    } finally {
      seen.isCalling = false;
    }
  };
  const tasks = [
    taskOf("root", ["child", "own/read"]),
    taskOf("child", ["own/read", "desk/first", "leaf"], { limits: { timeoutMs: childMs } }),
    taskOf("leaf"),
  ];
  const id = await startSourced(durable, server, tasks, { handlers: { root, child } });
  await expect.poll(() => storedSteps(durable.database, id), patience).toHaveLength(7);
  await durable.runs().close(0);
  const saved = await storedSteps(durable.database, id);
  const before = events.length;
  seen.isHeld = false;
  runsTime.block(awayMs);
  await durable.launch();
  durable.runs().ready();
  const output = await outputOfRun(durable, id);
  expect((await storedSteps(durable.database, id)).slice(0, saved.length)).toEqual(saved);
  const disposed = events.slice(before).filter(event => event.startsWith("disposed "));
  // The first list is that of the run itself.
  return { id, output, read, disposed, requests: world.requests.slice(1) };
}

const wentOn = { child: { refused: "without a reason" }, own: { from: "own/read" } };

durableTest(
  "a child that is taken up after its end calls no task any more, and its run goes on",
  async ({ durable }) => {
    const run = await takenUp(durable, "leaf", 2 * childMs, () => undefined);
    expect(run.output).toEqual(wentOn);
    expect(run.disposed).toEqual(["disposed child", "disposed root"]);
    // By the child before the run was closed, and by the root.
    expect(run.read).toHaveBeenCalledTimes(2);
    const close = await savedBody({ id: run.id, step: 7, head: { kind: "close", path: "0/0" } });
    expect(close).toMatchObject({ status: "failed", error: "timeout" });
  },
);

durableTest(
  "a child that is taken up sends nothing after the rest of its time, before a timer tells",
  async ({ durable }) => {
    const asked = vi.fn(() => {
      // Less than the child has in all.
      runsTime.block(childMs * 0.75);
    });
    const run = await takenUp(durable, "desk_first", childMs / 2, asked);
    expect(asked).toHaveBeenCalledOnce();
    expect(run.output).toEqual(wentOn);
    expect(run.requests).toEqual([]);
  },
);

durableTest("a child that is taken up within its time sends what it may", async ({ durable }) => {
  const run = await takenUp(durable, "desk_first", childMs / 2, () => undefined);
  expect(run.output).toMatchObject({ child: { from: "desk/first" } });
  expect(run.requests).toHaveLength(2);
});
