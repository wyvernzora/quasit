import { setImmediate } from "node:timers/promises";

import { Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { afterEach, expect, it, vi } from "vitest";

import { type HostTool, limitsFor, type TaskRevision, type ToolPolicy } from "@quasit/core";

import { currentTerms } from "../../../dist/durable/admission/terms.js";
import { discover, type Discovering } from "../../../dist/durable/discovery/list.js";
import { fakeClock } from "../../support/durable/clock.ts";
import { graphOf, taskOf, toolOf } from "../../support/durable/graph.ts";
import { type Scripted, scripted } from "../../support/durable/scripted.ts";

const open = new AbortController().signal;
/** The library runs in this process too, so the timers of the process are not to be stopped. */
let clock = fakeClock();
const listed = (name: string, targets: string[]) => ({
  name,
  status: "listed",
  tools: targets.map(target => expect.objectContaining({ contract: toolOf(target).contract }) as unknown),
  grants: targets.map(target => expect.objectContaining({ target, allowed: true }) as unknown),
});
const unavailable = (name: string) => ({ name, status: "unavailable" });

/** What discovers for a run of the first task. Its terms are of now, so what changes later is no part of them. */
function discovering(tasks: TaskRevision[], { connections }: Scripted, given: Partial<Discovering> = {}): Discovering {
  const graph = graphOf(...tasks);
  const policy = () => true;
  const terms = currentTerms(graph, { tools: [], policy, connections });
  return {
    graph,
    terms,
    limits: limitsFor(),
    connections,
    policy,
    clock,
    checkOwner: () => Promise.resolve(),
    ...given,
  };
}

afterEach(() => {
  // Every way out of a discovery clears its timer.
  expect(clock.armed()).toBe(0);
  clock = fakeClock();
});

it("lists each source once and keeps what the run binds of it, in the order of the terms and of the source", async () => {
  const first = Promise.withResolvers<HostTool[]>();
  const read = toolOf("b/read", { driver: "http", schemaTier: "foreign", readOnly: true });
  const world = scripted({ b: [], a: [toolOf("a/one")] });
  world.answer("b", () => first.promise);
  const root = taskOf("root", ["b/write", "a/one", "step", "b/missing"]);
  const step = taskOf("step", ["b/read", { alias: "again", target: "b/write" }, "a/one"]);
  const policy: ToolPolicy = (caller, { alias }) => caller.manifest.name === "root" || alias !== "again";
  const found = discover(discovering([root, step], world, { policy }), open);
  await vi.waitFor(() => {
    expect(world.requests).toEqual(["list b.sentinel sentinel-1", "list a.sentinel sentinel-1"]);
  });
  first.resolve([read, toolOf("b/unused"), toolOf("b/write")]);
  const grant = (caller: TaskRevision, alias: string, target: string, allowed = true) => {
    return { callerRevision: caller.revision, alias, target, allowed };
  };
  expect(await found).toStrictEqual([
    {
      name: "b",
      status: "listed",
      tools: [
        { contract: read.contract, driver: "http", schemaTier: "foreign", readOnly: true },
        { contract: toolOf("b/write").contract, driver: "host", schemaTier: "strict" },
      ],
      grants: [
        grant(root, "b_write", "b/write"),
        grant(step, "b_read", "b/read"),
        grant(step, "again", "b/write", false),
      ],
    },
    {
      name: "a",
      status: "listed",
      tools: [{ contract: toolOf("a/one").contract, driver: "host", schemaTier: "strict" }],
      grants: [grant(root, "a_one", "a/one"), grant(step, "a_one", "a/one")],
    },
  ]);
  expect(world.requests).toHaveLength(2);
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
});

const both = [taskOf("root", ["a/one", "b/one"])];
const twoSources = () => scripted({ a: [toolOf("a/one")], b: [toolOf("b/one")] });

it.each<[string, (world: Scripted) => void]>([
  ["fails", ({ answer }) => answer("a", () => Promise.reject(new Error("sentinel")))],
  ["lists a tool twice", ({ answer }) => answer("a", [toolOf("a/one"), toolOf("a/two"), toolOf("a/two")])],
  ["lists another source's tool", ({ answer }) => answer("a", [toolOf("a/one"), toolOf("b/one")])],
  ["lists a tool without a name", ({ answer }) => answer("a", [toolOf("a/one"), toolOf("")])],
  [
    "is replaced while it lists, though only by another credential",
    ({ answer, rotate }) =>
      answer("a", async () => {
        // The other source, which is replaced too, has answered by then.
        await setImmediate();
        rotate();
        return [toolOf("a/one")];
      }),
  ],
])("a source that %s is unavailable, and another is not", async (_, change) => {
  const world = twoSources();
  const given = discovering(both, world);
  change(world);
  world.answer("b", signal => {
    expect(signal.aborted).toBe(false);
    return Promise.resolve([toolOf("b/one")]);
  });
  expect(await discover(given, open)).toEqual([unavailable("a"), listed("b", ["b/one"])]);
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
});

it("a source that leads elsewhere than at admission is not contacted", async () => {
  const world = twoSources();
  const given = discovering(both, world);
  world.move("a");
  expect(await discover(given, open)).toEqual([unavailable("a"), listed("b", ["b/one"])]);
  expect(world.requests).toEqual(["list b.sentinel sentinel-1"]);
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
});

it("a source that did not work at admission is not contacted once it does", async () => {
  const world = twoSources();
  const { terms, ...given } = discovering(both, world);
  const sources = terms.sources.map(source => (source.name === "a" ? { ...source, identity: null } : source));
  const found = await discover({ ...given, terms: { ...terms, sources } }, open);
  expect(found).toEqual([unavailable("a"), listed("b", ["b/one"])]);
  expect(world.leases).toEqual({ acquired: 1, released: 1 });
});

it.each([
  ["thirty seconds", {}, {}, 30_000],
  ["the run's own time, if that is less", { timeoutMs: 8_000 }, {}, 8_000],
  ["its root task's, if that is less still", { timeoutMs: 8_000 }, { limits: { timeoutMs: 5_000 } }, 5_000],
])("all sources together have %s, and one that goes on keeps its lease until it ends", async (...given) => {
  const [, ceilings, manifest, timeoutMs] = given;
  const world = twoSources();
  const late = Promise.withResolvers<HostTool[]>();
  let isStopped = false;
  world.answer("a", signal => {
    signal.addEventListener("abort", () => {
      isStopped = true;
    });
    return late.promise;
  });
  const root = taskOf("root", ["a/one", "b/one"], manifest);
  const settled = vi.fn();
  const found = discover(discovering([root], world, { limits: limitsFor(ceilings) }), open);
  void found.then(settled);
  await setImmediate();
  clock.advance(timeoutMs - 1);
  await setImmediate();
  expect(settled).not.toHaveBeenCalled();
  expect(isStopped).toBe(false);
  clock.advance(1);
  expect(isStopped).toBe(true);
  expect(await found).toEqual([unavailable("a"), listed("b", ["b/one"])]);
  expect(world.leases).toEqual({ acquired: 2, released: 1 });
  late.resolve([toolOf("a/one")]);
  await setImmediate();
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
});

it("a run without any time contacts nothing", async () => {
  const world = twoSources();
  const given = discovering(both, world, { limits: limitsFor({ timeoutMs: 0 }) });
  expect(await discover(given, open)).toEqual([unavailable("a"), unavailable("b")]);
  expect(world.requests).toEqual([]);
  expect(world.leases.acquired).toBe(world.leases.released);
});

it.each([
  ["first", 1, [unavailable("a"), unavailable("b")], 0],
  ["second", 2, [listed("a", ["a/one"]), listed("b", ["b/one"])], 2],
])("the %s check of the owner is waited for after the time is over", async (_, pending, listing, requests) => {
  const world = twoSources();
  const owned = Promise.withResolvers<undefined>();
  let checks = 0;
  const checkOwner = () => (++checks === pending ? owned.promise : Promise.resolve());
  const settled = vi.fn();
  const found = discover(discovering(both, world, { checkOwner }), open);
  void found.then(settled);
  await setImmediate();
  expect(checks).toBe(pending);
  clock.advance(1_000_000);
  await setImmediate();
  expect(settled).not.toHaveBeenCalled();
  owned.resolve(undefined);
  expect(await found).toEqual(listing);
  expect(checks).toBe(2);
  expect(world.requests).toHaveLength(requests);
  expect(world.leases).toEqual({ acquired: requests, released: requests });
});

it("a run without any time contacts nothing when the clock was set back while its owner was checked", async () => {
  const world = twoSources();
  const owned = Promise.withResolvers<undefined>();
  const given = discovering(both, world, { limits: limitsFor({ timeoutMs: 0 }), checkOwner: () => owned.promise });
  const found = discover(given, open);
  clock.set(-1);
  owned.resolve(undefined);
  expect(await found).toEqual([unavailable("a"), unavailable("b")]);
  expect(world.requests).toEqual([]);
});

it.each([
  [7_999, [listed("a", ["a/one"]), listed("b", ["b/one"])], 2],
  [8_000, [unavailable("a"), unavailable("b")], 0],
])("a run of 8 seconds that was too busy for its timer until %d ms", async (now, listing, requests) => {
  const world = twoSources();
  const owned = Promise.withResolvers<undefined>();
  const checkOwner = vi.fn(() => Promise.resolve()).mockReturnValueOnce(owned.promise);
  const given = discovering(both, world, { limits: limitsFor({ timeoutMs: 8_000 }), checkOwner });
  const found = discover(given, open);
  // Unlike an advance, this calls nothing that has come due.
  clock.set(now);
  owned.resolve(undefined);
  expect(await found).toEqual(listing);
  expect(world.requests).toHaveLength(requests);
});

it("a policy that throws at what a source listed ends the discovery", async () => {
  const broken = new Error("the policy is broken");
  const policy = () => {
    throw broken;
  };
  await expect(discover(discovering(both, twoSources(), { policy }), open)).rejects.toBe(broken);
});

it("a close stops the lists and leaves no answer, also not once they have ended", async () => {
  const world = twoSources();
  const late = Promise.withResolvers<HostTool[]>();
  const stopped = vi.fn();
  world.answer("a", signal => {
    signal.addEventListener("abort", stopped);
    return late.promise;
  });
  const closing = new AbortController();
  const settled = vi.fn();
  discover(discovering(both, world), closing.signal).then(settled, settled);
  await setImmediate();
  closing.abort();
  await setImmediate();
  expect(stopped).toHaveBeenCalledOnce();
  expect(world.leases).toEqual({ acquired: 2, released: 1 });
  expect(clock.armed()).toBe(0);
  late.resolve([toolOf("a/one")]);
  await setImmediate();
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
  expect(settled).not.toHaveBeenCalled();
});

it("a run that another execution took is left to it, also when the lists are closed meanwhile", async () => {
  const lost = new LibraryError.DBOSWorkflowConflictError("one");
  const closing = new AbortController();
  const owned = Promise.withResolvers<undefined>();
  const checkOwner = vi.fn<() => Promise<void>>().mockResolvedValueOnce().mockReturnValueOnce(owned.promise);
  const settled = vi.fn();
  discover(discovering(both, twoSources(), { checkOwner }), closing.signal).then(settled, settled);
  await vi.waitFor(() => {
    expect(checkOwner).toHaveBeenCalledTimes(2);
  });
  closing.abort();
  owned.reject(lost);
  await setImmediate();
  expect(settled.mock.calls).toEqual([[lost]]);
});

it.each([
  ["before a source is asked", 1, []],
  ["while the sources answer", 2, ["list a.sentinel sentinel-1", "list b.sentinel sentinel-1"]],
])("a run that another execution took %s has no listing", async (_, failing, requests) => {
  const lost = new Error("another execution owns the run");
  let checks = 0;
  const checkOwner = () => (++checks === failing ? Promise.reject(lost) : Promise.resolve());
  const world = twoSources();
  await expect(discover(discovering(both, world, { checkOwner }), open)).rejects.toBe(lost);
  expect(world.requests).toEqual(requests);
  expect(world.leases.acquired).toBe(world.leases.released);
});

it("a run without sources asks nothing, and nobody whether it is still owned", async () => {
  const checkOwner = vi.fn(() => Promise.resolve());
  expect(await discover(discovering([taskOf("root")], scripted({}), { checkOwner }), open)).toEqual([]);
  expect(checkOwner).not.toHaveBeenCalled();
});

/** The bytes that a call of `a/one` at the first level leaves for its driver, in the room of 50,000. */
const room = 50_000 - "a/one".length - "0/".length - 16;

it.each([
  ["as it is", (bytes: number) => "d".repeat(bytes)],
  ["in the bytes of its JSON text", (bytes: number) => "\u0000é".repeat(Math.floor(bytes / 8)) + "d".repeat(bytes % 8)],
])("a driver's name is counted %s, with the path and the target", async (_, nameOf) => {
  const world = scripted({ a: [toolOf("a/one", { driver: nameOf(room) })] });
  const given = discovering([taskOf("root", ["a/one"])], world);
  expect(await discover(given, open)).toMatchObject([{ status: "listed", tools: [{ driver: nameOf(room) }] }]);
  world.answer("a", [toolOf("a/one", { driver: nameOf(room + 1) })]);
  await expect(discover(given, open)).rejects.toThrow("record_too_large: the path and the names of a call");
  expect(world.requests.filter(request => !request.startsWith("list"))).toEqual([]);
});

it("a tool of a lost source counts with the driver that an answer of the test plan is recorded under", async () => {
  const target = `a/${"n".repeat(room + "one".length - "host".length)}`;
  const world = scripted({ a: [] });
  world.answer("a", () => Promise.reject(new Error("away")));
  expect(await discover(discovering([taskOf("root", [target])], world), open)).toEqual([unavailable("a")]);
  const longer = discovering([taskOf("root", [target + "n"])], world);
  await expect(discover(longer, open)).rejects.toThrow("record_too_large");
});
