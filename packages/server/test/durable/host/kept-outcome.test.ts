import { expect, onTestFinished } from "vitest";

import { codes, type HostTool, QuasitError } from "@quasit/core";

import { runsTime } from "../../support/durable/clock.ts";
import { taskOf, toolOf } from "../../support/durable/graph.ts";
import { outline, patience, statusOf } from "../../support/durable/hosted.ts";
import { beforeStoring, gate } from "../../support/durable/library.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { outputOfRun, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import { logged } from "../../support/durable/traces.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { events, type Handler } from "../../support/durable/world.ts";

const wholeMs = 600_000;

/** Start a run whose root does this and may call the one tool, which does that. */
function started(durable: DurableWorker, root: Handler, execute: HostTool["execute"] = () => Promise.resolve({})) {
  onTestFinished(runsTime.reset);
  const { connections } = scripted({ a: [toolOf("a/one", { execute })] });
  const server = { connections, tools: [], policy: () => true, checkOwner: () => Promise.resolve() };
  return startSourced(durable, server, [taskOf("root", ["a/one"])], { handlers: { root } });
}

/** A tool that ends only after the run's time, which is over right after the root has ended. */
function outlivingTool() {
  const { promise: begun, resolve: begin } = Promise.withResolvers<undefined>();
  const execute: HostTool["execute"] = (_, signal) =>
    new Promise(resolve => {
      signal.addEventListener("abort", () => {
        runsTime.block(wholeMs);
        resolve({});
      });
      begin(undefined);
    });
  return { begun, execute };
}

const closed = ["4 5:5:0/0:result", "5 5:5:0:close"];

durableTest("a run whose root answered in time keeps that when its call ends after its time", async ({ durable }) => {
  const { begun, execute } = outlivingTool();
  const root: Handler = async ({ call }) => {
    void call("a_one", {});
    await begun;
    return { answered: true };
  };
  const id = await started(durable, root, execute);
  await expect(outputOfRun(durable, id)).resolves.toEqual({ answered: true });
  expect((await outline(durable.database, id)).slice(4)).toEqual(closed);
});

durableTest("a run whose root failed in time keeps that when its call ends after its time", async ({ durable }) => {
  const { begun, execute } = outlivingTool();
  const root: Handler = async ({ call }) => {
    void call("a_one", {});
    await begun;
    throw new QuasitError(codes.provider, "sentinel");
  };
  const id = await started(durable, root, execute);
  await expect(durable.runs().result(id)).rejects.toThrow("provider");
  expect((await outline(durable.database, id)).slice(4)).toEqual(closed);
});

/** A root that notices the end of its time and goes on until the gate opens. */
function ignoringRoot() {
  const release = gate();
  const root: Handler = async invocation => {
    runsTime.block(wholeMs);
    expect(() => {
      invocation.emit({ type: "progress", text: "on" });
    }).toThrow("timed out");
    await release.pass();
    events.push("released");
    return { late: true };
  };
  return { release, root };
}

const closeOfRoot = 3;

durableTest(
  "a run whose root ignores its end is closed at once and ends once that has stopped",
  async ({ durable }) => {
    const { release, root } = ignoringRoot();
    const before = events.length;
    const id = await started(durable, root);
    await expect.poll(() => outline(durable.database, id), patience).toHaveLength(closeOfRoot + 1);
    expect((await outline(durable.database, id)).at(-1)).toBe("3 5:5:0:close");
    expect(await statusOf(durable.database, id)).toBe("PENDING");
    release.open();
    await expect(durable.runs().result(id)).rejects.toThrow("timeout");
    expect(events.slice(before)).toEqual(["released", "disposed root", "threw SafeFailure: timeout"]);
  },
);

durableTest("a run whose close is not stored after its time ends as that and not as timeout", async ({ durable }) => {
  const { release, root } = ignoringRoot();
  const refused = gate();
  onTestFinished(async () => {
    // The library is its own again from its next launch.
    await durable.runs().close(0);
    await durable.launch();
  });
  beforeStoring("recordOperationResult", step => {
    if (step !== closeOfRoot) {
      return Promise.resolve();
    }
    void refused.pass();
    return Promise.reject(new Error("the database is broken"));
  });
  const log = await logged(async () => {
    const id = await started(durable, root);
    await expect.poll(refused.come, patience).toBe(1);
    release.open();
    await expect(durable.runs().result(id)).rejects.toThrow("internal");
  });
  expect(log).toContain('"code":"evaluation_failed"');
});
