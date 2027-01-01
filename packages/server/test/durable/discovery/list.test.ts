import { setImmediate } from "node:timers/promises";

import { Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { afterEach, expect, it, vi } from "vitest";

import { type HostTool, limitsFor, type TaskRevision, type ToolPolicy } from "@quasit/core";

import { currentTerms } from "../../../dist/durable/admission/terms.js";
import { ConfirmedCancellationError } from "../../../dist/durable/cancellation/attempts.js";
import { CancellationRequestedError } from "../../../dist/durable/cancellation/requested.js";
import { discover, type Discovering } from "../../../dist/durable/discovery/list.js";
import { runClock } from "../../../dist/durable/host/clock.js";
import { checkInTime } from "../../../dist/durable/host/ownership.js";
import { fakeClock } from "../../support/durable/clock.ts";
import { fenced } from "../../support/durable/fence.ts";
import { graphOf, taskOf, toolOf } from "../../support/durable/graph.ts";
import { reachOver } from "../../support/durable/reach.ts";
import { type Scripted, scripted } from "../../support/durable/scripted.ts";
import { contentHost } from "../../support/durable/sending.ts";

const open = new AbortController().signal;
/** The library runs in this process too, so the timers of the process are not to be stopped. */
let clock = fakeClock();
let wall = fakeClock();
/** What is left of a run's time that began now. */
const timed = (timeoutMs: number) =>
  runClock(
    { claimedAt: wall.now(), capAt: wall.now() + timeoutMs },
    { hostMs: timeoutMs, rootTaskMs: timeoutMs },
    { ...clock, now: () => wall.now(), monotonic: () => clock.now() },
  );
const timeOver = { code: "timeout" };
const listed = (name: string, targets: string[]) => ({
  name,
  status: "listed",
  tools: targets.map(target => expect.objectContaining({ contract: toolOf(target).contract }) as unknown),
  grants: targets.map(target => expect.objectContaining({ target, allowed: true }) as unknown),
});
const unavailable = (name: string) => ({ name, status: "unavailable" });

/** What discovers for a run of the first task. Its terms are of now, so what changes later is no part of them. */
function discovering(tasks: TaskRevision[], { connections }: Scripted, given: Partial<Discovering> = {}): Discovering {
  const { clock = timed(1_800_000), checkOwner = () => Promise.resolve(), ...rest } = given;
  const graph = graphOf(...tasks);
  const policy = () => true;
  const fence = rest.fence ?? fenced().fence;
  const terms = currentTerms(graph, { tools: [], policy, connections });
  return {
    graph,
    terms,
    limits: limitsFor(),
    reach: reachOver(connections),
    policy,
    clock,
    late: new Set(),
    checkOwner: signal => checkInTime(checkOwner, { clock, signal }),
    park: () => new Promise(() => undefined),
    fence,
    stopping: fence.decided,
    ...rest,
  };
}

afterEach(() => {
  // Every way out of a discovery clears its timer.
  expect(clock.armed()).toBe(0);
  clock = fakeClock();
  wall = fakeClock();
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

it("a test run asks no source and takes no connection, and has each as unavailable", async () => {
  const world = twoSources();
  const given = discovering(both, world);
  const terms = { ...given.terms, state: "private" as const };
  expect(await discover({ ...given, terms }, open)).toEqual([unavailable("a"), unavailable("b")]);
  expect(world.leases).toEqual({ acquired: 0, released: 0 });
  expect(world.requests).toEqual([]);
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

/** Lists of which the first goes on until it is let go, whatever its signal says. */
function lateSource() {
  const world = twoSources();
  const late = Promise.withResolvers<HostTool[]>();
  const stopped = vi.fn();
  world.answer("a", signal => {
    signal.addEventListener("abort", stopped);
    return late.promise;
  });
  return {
    world,
    stopped,
    letGo: () => {
      late.resolve([toolOf("a/one")]);
    },
  };
}

it.each([
  ["stands still", 0],
  ["jumps forward", 10 ** 9],
  ["is set back", -(10 ** 9)],
])(
  "all sources together have thirty seconds while the system clock %s, and one that goes on keeps its lease until it ends",
  async (_, jump) => {
    const { world, stopped, letGo } = lateSource();
    const settled = vi.fn();
    const given = discovering(both, world);
    wall.advance(jump);
    const found = discover(given, open);
    void found.then(settled);
    await setImmediate();
    wall.advance(jump);
    clock.advance(29_999);
    await setImmediate();
    expect(settled).not.toHaveBeenCalled();
    expect(stopped).not.toHaveBeenCalled();
    clock.advance(1);
    expect(stopped).toHaveBeenCalledOnce();
    expect(await found).toEqual([unavailable("a"), listed("b", ["b/one"])]);
    expect(world.leases).toEqual({ acquired: 2, released: 1 });
    letGo();
    await setImmediate();
    expect(world.leases).toEqual({ acquired: 2, released: 2 });
  },
);

it.each([
  ["and is no longer waited for", 30_000, [unavailable("a"), unavailable("b")], ["list a.sentinel sentinel-1"]],
  [
    "for no longer than a check is believed",
    999,
    [listed("a", ["a/one"]), listed("b", ["b/one"])],
    ["list a.sentinel sentinel-1", "list b.sentinel sentinel-1"],
  ],
])("a source that holds the process %s lets the next be asked only in time", async (_, ms, listing, requests) => {
  const world = twoSources();
  world.answer("a", () => {
    // Unlike an advance, this calls nothing that has come due.
    clock.set(ms);
    return Promise.resolve([toolOf("a/one")]);
  });
  expect(await discover(discovering(both, world), open)).toEqual(listing);
  expect(world.requests).toEqual(requests);
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
});

it("a source whose connections take all of the time to hand over is not asked", async () => {
  const world = twoSources();
  const { connections } = world;
  const acquire = () => {
    clock.set(30_000);
    return connections.acquire();
  };
  const given = discovering(both, world, { reach: reachOver({ acquire }) });
  expect(await discover(given, open)).toEqual([unavailable("a"), unavailable("b")]);
  expect(world.requests).toEqual([]);
  expect(world.leases).toEqual({ acquired: 1, released: 1 });
});

it("an answer that comes while the process was too busy for the timer is late, and an earlier one is not", async () => {
  const world = twoSources();
  world.answer("a", async () => {
    await setImmediate();
    clock.set(30_000);
    return [toolOf("a/one")];
  });
  expect(await discover(discovering(both, world), open)).toEqual([unavailable("a"), listed("b", ["b/one"])]);
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
});

it("sources that go on when the run's own time ends leave no listing, but its end", async () => {
  const { world, stopped, letGo } = lateSource();
  const checkOwner = vi.fn(() => Promise.resolve());
  const found = discover(discovering(both, world, { clock: timed(8_000), checkOwner }), open);
  const ended = expect(found).rejects.toMatchObject(timeOver);
  await setImmediate();
  clock.advance(7_999);
  expect(stopped).not.toHaveBeenCalled();
  clock.advance(1);
  expect(stopped).toHaveBeenCalledOnce();
  await ended;
  expect(checkOwner).toHaveBeenCalledOnce();
  letGo();
  await setImmediate();
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
});

it("a run without any time contacts nothing, nor asks who owns it", async () => {
  const world = twoSources();
  const checkOwner = vi.fn(() => Promise.resolve());
  const given = discovering(both, world, { clock: timed(0), checkOwner });
  await expect(discover(given, open)).rejects.toMatchObject(timeOver);
  expect(checkOwner).not.toHaveBeenCalled();
  expect(world.requests).toEqual([]);
  expect(world.leases.acquired).toBe(0);
});

it.each([
  ["first", 1],
  ["second", 2],
])("the %s check of the owner takes nothing off the time of the sources", async (_, pending) => {
  const world = twoSources();
  const owned = Promise.withResolvers<undefined>();
  let checks = 0;
  const checkOwner = () => (++checks === pending ? owned.promise : Promise.resolve());
  const settled = vi.fn();
  const found = discover(discovering(both, world, { checkOwner }), open);
  void found.then(settled);
  await setImmediate();
  expect(checks).toBe(pending);
  clock.advance(30_000);
  await setImmediate();
  expect(settled).not.toHaveBeenCalled();
  owned.resolve(undefined);
  expect(await found).toEqual([listed("a", ["a/one"]), listed("b", ["b/one"])]);
  expect(checks).toBe(2);
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
});

it.each([
  [1, 7_999, 2],
  [1, 8_000, 0],
  [2, 7_999, 2],
  [2, 8_000, 2],
])("a run of 8 seconds that was too busy for its timer in check %d of the owner until %d ms", async (...given) => {
  const [busy, now, requests] = given;
  const world = twoSources();
  let checks = 0;
  const checkOwner = () => {
    if (++checks === busy) {
      // Unlike an advance, this calls nothing that has come due.
      clock.set(now);
    }
    return Promise.resolve();
  };
  const found = discover(discovering(both, world, { clock: timed(8_000), checkOwner }), open);
  if (now < 8_000) {
    await expect(found).resolves.toEqual([listed("a", ["a/one"]), listed("b", ["b/one"])]);
  } else {
    await expect(found).rejects.toMatchObject(timeOver);
  }
  expect(world.requests).toHaveLength(requests);
  expect(world.leases).toEqual({ acquired: requests, released: requests });
});

it("a check that fails only once the time of the sources is over ends the discovery all the same", async () => {
  const world = twoSources();
  const holdPermission = () => {
    clock.set(30_000);
    return Promise.reject(new Error("the database is away"));
  };
  const given = discovering(both, world, { reach: reachOver(world.connections, { ...contentHost, holdPermission }) });
  await expect(discover(given, open)).rejects.toMatchObject({ name: "FailedCheckError" });
  expect(world.requests).toEqual([]);
});

const broken = new Error("the policy is broken");
const lost = new LibraryError.DBOSWorkflowConflictError("one");

it.each([
  ["ends the discovery", 7_999, broken, broken],
  ["once the run's time is over is not why it ends", 8_000, broken, expect.objectContaining(timeOver)],
  ["as the library does is, whenever it comes", 8_000, lost, lost],
])("a policy that throws at what a source listed %s", async (_, now, thrown, end) => {
  const policy = () => {
    clock.set(now);
    throw thrown;
  };
  const settled = vi.fn();
  discover(discovering(both, twoSources(), { clock: timed(8_000), policy }), open).then(settled, settled);
  await vi.waitFor(() => {
    expect(settled.mock.calls).toEqual([[end]]);
  });
});

it.each([
  ["to the last millisecond", 7_999],
  ["whole", 8_000],
])("a policy that uses up the time of the run %s as the listing is built", async (_, now) => {
  const policy = () => {
    clock.set(now);
    return true;
  };
  const found = discover(discovering(both, twoSources(), { clock: timed(8_000), policy }), open);
  if (now < 8_000) {
    await expect(found).resolves.toHaveLength(2);
  } else {
    await expect(found).rejects.toMatchObject(timeOver);
  }
});

it("a close stops the lists and leaves no answer, also not once they have ended", async () => {
  const { world, stopped, letGo } = lateSource();
  const closing = new AbortController();
  const settled = vi.fn();
  const park = vi.fn(() => new Promise<never>(() => undefined));
  discover(discovering(both, world, { park }), closing.signal).then(settled, settled);
  await setImmediate();
  closing.abort();
  await setImmediate();
  expect(stopped).toHaveBeenCalledOnce();
  expect(world.leases).toEqual({ acquired: 2, released: 1 });
  expect(clock.armed()).toBe(0);
  expect(park).not.toHaveBeenCalled();
  letGo();
  await setImmediate();
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
  expect(park).toHaveBeenCalledOnce();
  expect(settled).not.toHaveBeenCalled();
});

it("a run that another execution took is left to it, also when the lists are closed meanwhile", async () => {
  const closing = new AbortController();
  const owned = Promise.withResolvers<undefined>();
  const checkOwner = vi.fn<() => Promise<void>>().mockResolvedValueOnce().mockReturnValueOnce(owned.promise);
  const settled = vi.fn();
  // Not through `checkInTime`, which the close would end first.
  discover({ ...discovering(both, twoSources()), checkOwner }, closing.signal).then(settled, settled);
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

const tooLong = () => scripted({ a: [toolOf("a/one", { driver: "d".repeat(room + 1) })] });

it("names too long to record are why a discovery ends, also once the run's time is over", async () => {
  const policy = () => {
    clock.set(8_000);
    return true;
  };
  const given = discovering([taskOf("root", ["a/one"])], tooLong(), { clock: timed(8_000), policy });
  await expect(discover(given, open)).rejects.toThrow("record_too_large");
});

it("names too long to record leave no answer once the runs close", async () => {
  const closing = new AbortController();
  const policy = () => {
    closing.abort();
    return true;
  };
  const settled = vi.fn();
  discover(discovering([taskOf("root", ["a/one"])], tooLong(), { policy }), closing.signal).then(settled, settled);
  await setImmediate();
  await setImmediate();
  expect(settled).not.toHaveBeenCalled();
});

it("a tool of a lost source counts with the driver that an answer of the test plan is recorded under", async () => {
  const target = `a/${"n".repeat(room + "one".length - "host".length)}`;
  const world = scripted({ a: [] });
  world.answer("a", () => Promise.reject(new Error("away")));
  expect(await discover(discovering([taskOf("root", [target])], world), open)).toEqual([unavailable("a")]);
  const longer = discovering([taskOf("root", [target + "n"])], world);
  await expect(discover(longer, open)).rejects.toThrow("record_too_large");
});

const confirmed = expect.any(ConfirmedCancellationError) as unknown;
const allAsked = ["list a.sentinel sentinel-1", "list b.sentinel sentinel-1"];

it.each([
  { when: "before the first check of its owner", until: "that is decided", nth: 1, requests: [] },
  { when: "while its sources answer", until: "that is decided", nth: undefined, requests: allAsked },
  { when: "as its owner is checked again", until: "that is decided", nth: 2, requests: allAsked },
  { when: "as its owner is checked again", until: "its time is over", nth: 2, requests: allAsked },
])("a run that is asked to be cancelled $when has no listing and no failure until $until", async given => {
  const { fence, close, decide } = fenced();
  let checks = 0;
  const checkOwner = () =>
    ++checks === given.nth ? Promise.reject(new CancellationRequestedError("asked")) : Promise.resolve();
  const world = twoSources();
  // The last that is asked.
  world.answer("b", async () => {
    await (given.nth === undefined && close());
    return [toolOf("b/one")];
  });
  const settled = vi.fn();
  discover(discovering(both, world, { clock: timed(8_000), checkOwner, fence }), open).then(settled, settled);
  await setImmediate();
  expect(settled).not.toHaveBeenCalled();
  expect(world.requests).toEqual(given.requests);
  expect(world.leases.acquired).toBe(world.leases.released);
  const isDecided = given.until === "that is decided";
  if (isDecided) {
    decide();
  } else {
    clock.advance(8_000);
  }
  await setImmediate();
  expect(settled.mock.calls).toEqual([[isDecided ? confirmed : expect.objectContaining(timeOver)]]);
});

it("no source is asked once the gate of its run has closed", async () => {
  const { fence, close } = fenced();
  const world = twoSources();
  await close();
  const settled = vi.fn();
  const closing = new AbortController();
  const park = vi.fn(() => new Promise<never>(() => undefined));
  discover(discovering(both, world, { fence, park }), closing.signal).then(settled, settled);
  await setImmediate();
  expect(world.requests).toEqual([]);
  // A close comes before the decision, and leaves the run to the next launch.
  closing.abort();
  await setImmediate();
  expect(park).toHaveBeenCalledOnce();
  expect(settled).not.toHaveBeenCalled();
});

it("a source that is slow to answer is waited for no longer once the run was cancelled", async () => {
  const { world, stopped, letGo } = lateSource();
  const { fence, decide } = fenced();
  const late = new Set<Promise<unknown>>();
  const found = discover(discovering(both, world, { fence, late }), open);
  const refused = expect(found).rejects.toEqual(confirmed);
  await setImmediate();
  decide();
  await refused;
  expect(stopped).toHaveBeenCalledOnce();
  // The connection is held for as long as the source goes on.
  expect(world.leases).toEqual({ acquired: 2, released: 1 });
  letGo();
  await Promise.allSettled(late);
  expect(world.leases).toEqual({ acquired: 2, released: 2 });
});

it("a run that the library stops as its sources answer has no listing, and ends by the library's reason", async () => {
  const { world, letGo } = lateSource();
  const stopping = new AbortController();
  const found = discover(discovering(both, world, { stopping: stopping.signal }), open);
  const refused = expect(found).rejects.toBe(lost);
  await setImmediate();
  stopping.abort(lost);
  await refused;
  letGo();
});
