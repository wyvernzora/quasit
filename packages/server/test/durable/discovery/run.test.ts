import { Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { expect, onTestFinished, vi } from "vitest";

import { type HostTool, ToolError } from "@quasit/core";

import { frameText } from "../../../dist/durable/frames/seal.js";
import { ceilingsFor } from "../../../dist/durable/journal/ceilings.js";
import { asAdmin } from "../../support/store/admin.ts";
import { runsTime } from "../../support/durable/clock.ts";
import { taskOf, toolOf } from "../../support/durable/graph.ts";
import { statusOf } from "../../support/durable/hosted.ts";
import { storedRun, storedSteps } from "../../support/durable/recorded.ts";
import { type Scripted, scripted } from "../../support/durable/scripted.ts";
import {
  outputOfRun,
  recordedListing,
  recordedResult,
  restart,
  type Server,
  settled,
  startSourced,
} from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { columnsHolding, logged } from "../../support/durable/traces.ts";
import { events, type Handler } from "../../support/durable/world.ts";

const patience = { timeout: 10_000 };
const refused = { refused: "Tool unavailable or no longer permitted" };
const unavailable = (name: string) => ({ name, status: "unavailable" });

/** A tool of the host's own whose calls go on until it is let go, unless they are stopped. */
function holdingTool() {
  const calls: string[] = [];
  let letGo = Promise.withResolvers<undefined>();
  const execute: HostTool["execute"] = async (_, signal) => {
    calls.push("held");
    const stopped = new Promise<never>((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        reject(new Error("stopped"));
      });
    });
    await Promise.race([letGo.promise, stopped]);
    return { from: "own/hold" };
  };
  return {
    tool: toolOf("own/hold", { execute }),
    calls,
    letGo: () => {
      letGo.resolve(undefined);
      letGo = Promise.withResolvers();
    },
  };
}

const serverOf = ({ connections }: Scripted, given: Partial<Server> = {}): Server => ({
  connections,
  tools: [],
  policy: () => true,
  checkOwner: () => Promise.resolve(),
  ...given,
});

/** Until the test lets go, or the run stops. */
const heldBy = (gate: Promise<unknown>, signal: AbortSignal) =>
  Promise.race([
    gate,
    new Promise(resolve => {
      signal.addEventListener("abort", resolve);
    }),
  ]);

/** Where a task waits between its calls until it is let go, or its run stops, and how often one has. */
function holdBetween() {
  const gate = Promise.withResolvers<undefined>();
  const waiting = vi.fn();
  return {
    waiting,
    wait: (signal: AbortSignal) => {
      waiting();
      return heldBy(gate.promise, signal);
    },
    letGo: () => {
      gate.resolve(undefined);
    },
  };
}

/** What the library's name of each step says, without its digest. */
const outline = async (database: string, id: string) =>
  (await storedSteps(database, id)).map(([number, name]) => `${String(number)} ${String(name).replace(/:[^:]*$/, "")}`);

durableTest("a run without sources records that first, and core's steps from the next on", async ({ durable }) => {
  const id = await startSourced(durable, serverOf(scripted({})), [taskOf("root")]);
  expect(await outputOfRun(durable, id)).toEqual({});
  expect(await outline(durable.database, id)).toEqual(["0 2", "1 2:3:0:open", "2 2:3:0:close"]);
  expect(await recordedListing(id)).toEqual([]);
});

durableTest(
  "a run whose sources answer in the other order is replayed over a gap without them",
  async ({ durable }) => {
    const { tool, calls } = holdingTool();
    const world = scripted({ a: [], b: [toolOf("b/one")] });
    const late = Promise.withResolvers<HostTool[]>();
    world.answer("a", () => late.promise);
    world.answer("b", () => {
      setImmediate(() => {
        late.resolve([toolOf("a/one")]);
      });
      return Promise.resolve([toolOf("b/one")]);
    });
    const tasks = [taskOf("root", ["a/one", "own/hold", "b/one"])];
    // All at once, so that the open of the last is saved before the result of the one before it.
    const root: Handler = async ({ call }) => ({
      ends: await Promise.all(["a_one", "own_hold", "b_one"].map(alias => call(alias, {}))),
    });
    const id = await startSourced(durable, serverOf(world, { tools: [tool] }), tasks, { handlers: { root } });
    const numbers = async () => (await storedSteps(durable.database, id)).map(([number]) => number);
    await expect.poll(numbers, patience).toEqual([0, 1, 2, 3, 4, 6]);
    const listing = await recordedListing(id);
    expect(listing.map(({ name, status }) => `${name} ${status}`)).toEqual(["a listed", "b listed"]);
    // Once for the discovery of each, and once more for the call.
    const before = ["list a", "list b", "list a", "a/one a"].map(request => `${request}.sentinel sentinel-1`);
    expect(world.requests).toEqual(before);

    world.answer("a", () => Promise.reject(new Error("away")));
    await restart(durable);
    await expect.poll(() => calls, patience).toHaveLength(2);
    expect(world.requests).toEqual(before);
    await restart(durable);
    await expect.poll(() => calls, patience).toHaveLength(3);
    expect(await outline(durable.database, id)).toEqual([
      ...["0 2", "1 2:3:0:open", "2 2:3:0/0:call", "3 2:3:0/0:result", "4 2:3:0/1:call", "6 2:3:0/2:call"],
    ]);
    await durable.runs().cancel(id);
  },
);

durableTest(
  "an attempt that begins once the run's time is over ends as that, though its saved steps lead into its tasks",
  async ({ durable }) => {
    const world = scripted({ a: [toolOf("a/one")] });
    const waiting = vi.fn();
    const root: Handler = async ({ call, signal }) => {
      await call("a_one", {});
      waiting();
      await heldBy(new Promise(() => undefined), signal);
      return {};
    };
    const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])], { handlers: { root } });
    await expect.poll(() => waiting.mock.calls, patience).toHaveLength(1);
    const saved = await outline(durable.database, id);
    onTestFinished(runsTime.reset);
    runsTime.block(600_000);
    await restart(durable);
    await expect.poll(() => statusOf(durable.database, id), patience).toBe("ERROR");
    await expect(durable.runs().result(id)).rejects.toThrow("timeout");
    expect(await outline(durable.database, id)).toEqual(saved);
    expect(world.requests).toHaveLength(3);
  },
);

/** Close the runs as soon as the library has stored the next step, before the run hears of it. */
function closeOnceStored(durable: DurableWorker) {
  const database = DBOSExecutor.globalInstance?.systemDatabase;
  if (!database) {
    throw new Error("The library is not launched");
  }
  const store = database.recordOperationResult.bind(database);
  const closed = Promise.withResolvers<undefined>();
  const spy = vi.spyOn(database, "recordOperationResult").mockImplementationOnce(async (...step) => {
    await store(...step);
    durable
      .runs()
      .close(0)
      .then(() => {
        closed.resolve(undefined);
      }, closed.reject);
  });
  onTestFinished(() => {
    spy.mockRestore();
  });
  return closed.promise;
}

durableTest("a discovery that failed in time is why the run ends, also by an attempt after it", async ({ durable }) => {
  const world = scripted({ a: [toolOf("a/one")] });
  const policy = vi.fn(() => {
    throw new Error("the policy is broken");
  });
  const closed = closeOnceStored(durable);
  const log = await logged(async () => {
    const id = await startSourced(durable, serverOf(world, { policy }), [taskOf("root", ["a/one"])]);
    await closed;
    expect(await statusOf(durable.database, id)).toBe("PENDING");
    expect(await outline(durable.database, id)).toEqual(["0 2"]);
    onTestFinished(runsTime.reset);
    runsTime.block(600_000);
    await durable.launch();
    durable.runs().ready();
    await expect(durable.runs().result(id)).rejects.toThrow("internal");
    expect(await outline(durable.database, id)).toEqual(["0 2"]);
  });
  expect(policy).toHaveBeenCalledOnce();
  expect(log).toContain('"msg":"run not evaluated"');
  expect(log).toContain('"code":"evaluation_failed"');
});

durableTest("a source that failed stays failed after a restart, and answers need it not", async ({ durable }) => {
  const world = scripted({ a: [] });
  world.answer("a", () => Promise.reject(new Error("sentinel of the source")));
  const { input, output } = toolOf("a/one").contract;
  const binding = { alias: "a_one", target: "a/one", expected: { input, output } };
  const gate = Promise.withResolvers<undefined>();
  const waiting = vi.fn();
  const root: Handler = async ({ call, signal, drained }) => {
    const first = await call("a_one", {});
    waiting();
    await heldBy(gate.promise, signal);
    const second = call("a_one", { n: 1 });
    drained?.();
    return { first, second: await second };
  };
  const answers = { "a/one": [{ input: { n: 1 }, output: { pinned: true } }, { output: { mocked: true } }] };
  const log = await logged(async () => {
    const id = await startSourced(durable, serverOf(world), [taskOf("root", [binding])], {
      test: { answers },
      handlers: { root },
    });
    await expect.poll(() => waiting.mock.calls, patience).toHaveLength(1);
    world.answer("a", [toolOf("a/one")]);
    await restart(durable);
    await expect.poll(() => waiting.mock.calls, patience).toHaveLength(2);
    gate.resolve(undefined);
    expect(await outputOfRun(durable, id)).toEqual({ first: { mocked: true }, second: { pinned: true } });
    expect(await recordedListing(id)).toEqual([unavailable("a")]);
  });
  expect(world.requests).toEqual(["list a.sentinel sentinel-1"]);
  expect(await columnsHolding("sentinel", durable.database)).toEqual([]);
  expect(log).not.toContain("sentinel");
});

durableTest.for([
  ["that is no test", undefined],
  ["whose test plan would make it live", { live: ["a/*"], answers: { "a/one": [{ output: {} }] } }],
] as const)("a lost source fails a run %s", async ([, test], { durable }) => {
  const world = scripted({ a: [] });
  world.answer("a", () => Promise.reject(new Error("away")));
  const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])], test && { test });
  await expect(durable.runs().result(id)).rejects.toThrow("unavailable");
  expect(world.requests).toHaveLength(1);
});

durableTest("a test run does not call a source, though its plan makes all of it live", async ({ durable }) => {
  const world = scripted({ a: [toolOf("a/one")] });
  const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])], { test: { live: ["a/*"] } });
  expect(await outputOfRun(durable, id)).toEqual({ a_one: refused });
  expect(world.requests).toEqual(["list a.sentinel sentinel-1"]);
});

durableTest("a run goes on without a source that is late, and ends once that has ended too", async ({ durable }) => {
  const world = scripted({ a: [] });
  const late = Promise.withResolvers<HostTool[]>();
  world.answer("a", () => late.promise);
  const tasks = [taskOf("root", ["a/one"])];
  const test = { answers: { "a/one": [{ output: { mocked: true } }] } };
  const id = await startSourced(durable, serverOf(world), tasks, { test });
  await expect.poll(() => world.requests, patience).toHaveLength(1);
  onTestFinished(runsTime.reset);
  runsTime.skip(30_000);
  await expect.poll(async () => (await outline(durable.database, id)).at(-1), patience).toBe("4 2:3:0:close");
  // By the end of another run this one would have ended as well.
  await outputOfRun(durable, await startSourced(durable, serverOf(scripted({})), [taskOf("root")]));
  expect(await storedRun(durable.database, id)).toMatchObject({ status: "PENDING" });
  expect(world.leases).toEqual({ acquired: 1, released: 0 });
  late.resolve([toolOf("a/one")]);
  expect(await outputOfRun(durable, id)).toEqual({ a_one: { mocked: true } });
  expect(world.leases).toEqual({ acquired: 1, released: 1 });
  expect(await recordedListing(id)).toEqual([unavailable("a")]);
});

durableTest("a run that fails without a source that is late also ends once that has ended", async ({ durable }) => {
  const world = scripted({ a: [], b: [] });
  const late = Promise.withResolvers<HostTool[]>();
  world.answer("a", () => late.promise);
  const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])]);
  await expect.poll(() => world.requests, patience).toHaveLength(1);
  onTestFinished(runsTime.reset);
  runsTime.skip(30_000);
  await expect.poll(() => outline(durable.database, id), patience).not.toEqual([]);
  // By the end of another run this one would have ended as well.
  await outputOfRun(durable, await startSourced(durable, serverOf(scripted({})), [taskOf("root")]));
  expect(await storedRun(durable.database, id)).toMatchObject({ status: "PENDING" });
  late.resolve([]);
  await expect(durable.runs().result(id)).rejects.toThrow("unavailable");
  expect(world.leases).toEqual({ acquired: 1, released: 1 });
});

durableTest("a close while the sources are asked leaves no answer for the next launch", async ({ durable }) => {
  const world = scripted({ a: [] });
  const late = Promise.withResolvers<HostTool[]>();
  world.answer("a", () => late.promise);
  const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])]);
  await expect.poll(() => world.requests, patience).toHaveLength(1);
  await durable.runs().close(0);
  expect(world.leases).toEqual({ acquired: 1, released: 0 });
  late.resolve([]);
  await expect.poll(() => world.leases, patience).toEqual({ acquired: 1, released: 1 });
  expect(await storedSteps(durable.database, id)).toEqual([]);
  expect(await storedRun(durable.database, id)).toMatchObject({ status: "PENDING" });
  world.answer("a", [toolOf("a/one")]);
  await durable.launch();
  durable.runs().ready();
  expect(await outputOfRun(durable, id)).toEqual({ a_one: { from: "a/one", input: {} } });
  expect(world.leases).toEqual({ acquired: 3, released: 3 });
});

durableTest("a revoked binding keeps its saved results, and another of its tool goes on", async ({ durable }) => {
  const { waiting, wait, letGo } = holdBetween();
  const world = scripted({ a: [toolOf("a/one")] });
  const root: Handler = async ({ call, signal, drained }) => {
    const before = await settled(call("a_one", {}));
    await wait(signal);
    const next = settled(call("a_one", {}));
    drained?.();
    return { before, after: await next, again: await settled(call("again", {})) };
  };
  const server = serverOf(world);
  const tasks = [taskOf("root", ["a/one", { alias: "again", target: "a/one" }])];
  const id = await startSourced(durable, server, tasks, { handlers: { root } });
  await expect.poll(() => waiting.mock.calls, patience).toHaveLength(1);
  server.policy = (_, { alias }) => alias !== "a_one";
  await restart(durable);
  await expect.poll(() => waiting.mock.calls, patience).toHaveLength(2);
  letGo();
  const answer = { from: "a/one", input: {} };
  const output = { before: answer, after: refused, again: answer };
  expect(await outputOfRun(durable, id)).toEqual(output);
  // The discovery, then a list and a call for each of the two that were made.
  expect(world.requests).toHaveLength(5);
});

durableTest("a policy that throws at a call refuses it, and nothing keeps what it threw", async ({ durable }) => {
  const world = scripted({ a: [toolOf("a/one")] });
  let isBroken = false;
  const policy = () => {
    if (isBroken) {
      throw new ToolError("policy-sentinel");
    }
    return true;
  };
  const root: Handler = async ({ call }) => {
    isBroken = true;
    return { caught: await settled(call("a_one", {})) };
  };
  const log = await logged(async () => {
    const id = await startSourced(durable, serverOf(world, { policy }), [taskOf("root", ["a/one"])], {
      handlers: { root },
    });
    expect(await outputOfRun(durable, id)).toEqual({ caught: refused });
    expect(await recordedResult(id)).toEqual({
      at: expect.any(Number) as number,
      status: "failed",
      error: "tool",
      message: "Tool failed: a_one",
      errorText: refused.refused,
      chargedBytes: refused.refused.length,
    });
  });
  expect(world.requests).toEqual(["list a.sentinel sentinel-1"]);
  expect(log).not.toContain("policy-sentinel");
});

durableTest(
  "a run that names a tool beside the host's own finds it missing, though its plan answers",
  async ({ durable }) => {
    const server = serverOf(scripted({}), { tools: [toolOf("kv/get")] });
    const test = { live: ["kv/get"], answers: { "kv/missing": [{ output: {} }] } };
    const id = await startSourced(durable, server, [taskOf("root", ["kv/get", "kv/missing"])], { test });
    await expect(durable.runs().result(id)).rejects.toThrow("unavailable");
    expect(await recordedListing(id)).toEqual([unavailable("kv")]);
  },
);

durableTest("a refused call is answered the same after a restart, without a request", async ({ durable }) => {
  const before = holdBetween();
  const after = holdBetween();
  const world = scripted({ a: [toolOf("a/one")] });
  const root: Handler = async ({ call, signal, drained }) => {
    await before.wait(signal);
    const refusal = settled(call("a_one", {}));
    drained?.();
    const caught = await refusal;
    await after.wait(signal);
    return { caught };
  };
  const log = await logged(async () => {
    const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])], { handlers: { root } });
    await expect.poll(() => before.waiting.mock.calls, patience).toHaveLength(1);
    world.move("a");
    before.letGo();
    await expect.poll(() => after.waiting.mock.calls, patience).toHaveLength(1);
    world.moveBack("a");
    await restart(durable);
    await expect.poll(() => after.waiting.mock.calls, patience).toHaveLength(2);
    after.letGo();
    expect(await outputOfRun(durable, id)).toEqual({ caught: refused });
  });
  expect(world.requests).toEqual(["list a.sentinel sentinel-1"]);
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
  expect(await columnsHolding("sentinel", durable.database)).toEqual([]);
  expect(log).not.toContain("sentinel");
});

durableTest.for([
  ["while the sources are asked", 1, 0],
  ["before a call", 3, 3],
  ["while the source of a call lists", 4, 3],
] as const)("a run that another execution took %s records nothing of it", async ([, failing, steps], { durable }) => {
  const world = scripted({ a: [toolOf("a/one")] });
  let checks = 0;
  const checkOwner = () =>
    ++checks === failing ? Promise.reject(new LibraryError.DBOSWorkflowConflictError(id)) : Promise.resolve();
  const id = await startSourced(durable, serverOf(world, { checkOwner }), [taskOf("root", ["a/one"])]);
  await expect.poll(() => events.filter(event => event.includes(id)), patience).toHaveLength(1);
  expect(await storedSteps(durable.database, id)).toHaveLength(steps);
  expect(await storedRun(durable.database, id)).toMatchObject({ status: "PENDING" });
  expect(world.requests.filter(request => !request.startsWith("list"))).toEqual([]);
  expect(world.leases.released).toBe(world.leases.acquired);
  await durable.runs().cancel(id);
});

durableTest(
  "a listing may fill the room of a record, and one byte more ends the run before a call",
  async ({ durable }) => {
    const { contract } = toolOf("a/one");
    const world = scripted({ a: [] });
    const startWith = (description: string) => {
      world.answer("a", [toolOf("a/one", { contract: { ...contract, description } })]);
      const limits = { maxBytes: 10_000 };
      return startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])], { limits });
    };
    const plain = await startWith("");
    await outputOfRun(durable, plain);
    const body = { at: Date.now(), listing: await recordedListing(plain) };
    const taken = Buffer.byteLength(frameText({ kind: "discovery", path: "0" }, body, Infinity));
    const room = ceilingsFor(10_000).frame - taken;
    const filling = "sentinel".padEnd(room, "s");
    expect(await outputOfRun(durable, await startWith(filling))).toEqual({ a_one: { from: "a/one", input: {} } });

    world.requests.length = 0;
    const log = await logged(async () => {
      const id = await startWith(filling + "s");
      await expect(durable.runs().result(id)).rejects.toThrow("record_too_large");
      expect(await storedSteps(durable.database, id)).toHaveLength(1);
    });
    expect(world.requests).toEqual(["list a.sentinel sentinel-1"]);
    expect(log).toContain("a record is over its ceiling");
    expect(log).not.toContain("sentinel");
    expect(await columnsHolding("sentinel", durable.database)).toEqual([]);
  },
);

durableTest(
  "a run taken over while its sources answer stores no listing, though its host did not see it",
  async ({ durable }) => {
    const world = scripted({ a: [] });
    world.answer("a", async () => {
      const taken = "UPDATE dbos.workflow_status SET owner_xid = 'another' WHERE workflow_uuid = $1";
      await asAdmin(taken, durable.database, [id]);
      return [toolOf("a/one")];
    });
    const id = await startSourced(durable, serverOf(world), [taskOf("root", ["a/one"])]);
    await expect.poll(() => events.filter(event => event.includes(id)), patience).toHaveLength(1);
    expect(events.at(-1)).toContain("no longer owned by this execution");
    expect(await storedSteps(durable.database, id)).toEqual([]);
    expect(await storedRun(durable.database, id)).toMatchObject({ status: "PENDING" });
    expect(world.requests).toHaveLength(1);
    await durable.runs().cancel(id);
  },
);

durableTest.for([
  ["while the sources are asked", 1, 1],
  ["before a call", 3, 3],
] as const)("a check of the owner that fails %s ends the run, without its reason", async (given, { durable }) => {
  const [, failing, steps] = given;
  const world = scripted({ a: [toolOf("a/one")] });
  let checks = 0;
  const checkOwner = () => (++checks === failing ? Promise.reject(new Error("sentinel")) : Promise.resolve());
  const log = await logged(async () => {
    const id = await startSourced(durable, serverOf(world, { checkOwner }), [taskOf("root", ["a/one"])]);
    await expect(durable.runs().result(id)).rejects.toThrow("internal");
    expect(await storedSteps(durable.database, id)).toHaveLength(steps);
  });
  expect(log).not.toContain("sentinel");
  expect(await columnsHolding("sentinel", durable.database)).toEqual([]);
});
