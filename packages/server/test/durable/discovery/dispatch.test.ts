import { once } from "node:events";

import { expect, it, onTestFinished, vi } from "vitest";

import {
  type HostTool,
  inMemoryKeyValueStore,
  type JsonObject,
  ToolError,
  type ToolPolicy,
  type ToolSource,
} from "@quasit/core";

import { currentTerms, storedTool } from "../../../dist/durable/admission/terms.js";
import { OwnerLostError } from "../../../dist/durable/changes/owner.js";
import { changingTools } from "../../../dist/durable/changes/tools.js";
import { CancellationRequestedError } from "../../../dist/durable/cancellation/requested.js";
import { type Dispatching, liveCalls } from "../../../dist/durable/discovery/dispatch.js";
import { keyValueTools } from "../../../dist/engine/tools/key-value.js";
import { localTools } from "../../../dist/engine/tools/local.js";
import { testedWaits } from "../../../dist/engine/tools/wait.js";
import { runsTime, timeLeft } from "../../support/durable/clock.ts";
import { fenced } from "../../support/durable/fence.ts";
import { graphOf, readingOnly, taskOf, toolOf } from "../../support/durable/graph.ts";
import { reachOver } from "../../support/durable/reach.ts";
import { type Scripted, scripted } from "../../support/durable/scripted.ts";

const root = taskOf("root", ["own/read", "a/one", { alias: "again", target: "a/one" }]);
const graph = graphOf(root);
const refusal = new ToolError("Tool unavailable or no longer permitted");
const at = "a.sentinel sentinel-1";
/** The same source with another credential. */
const renewed = "a.sentinel sentinel-2";

/** What a call is given whose task goes on. */
const goesOn = () => undefined;

/** Whatever JSON has made of it, as a recorded tool is. */
const reread = (tool: HostTool): HostTool => ({
  ...(JSON.parse(JSON.stringify(storedTool(tool))) as ReturnType<typeof storedTool>),
  execute: () => Promise.reject(new Error("A recorded tool cannot run")),
});

/** Calls by the root's bindings, each as it was recorded when `own` and `remote` were what the server had. */
function calling(
  remote: HostTool,
  { acquire, ...given }: Partial<Dispatching & Pick<Scripted["connections"], "acquire">> = {},
  own = toolOf("own/read"),
) {
  const world = scripted({ a: [remote] });
  const terms = currentTerms(graph, { tools: [own], policy: () => true, connections: world.connections });
  const stop = vi.fn();
  const decorate = liveCalls({
    terms,
    tools: [own],
    registered: readingOnly([own]),
    reach: reachOver(acquire ? { acquire } : world.connections),
    policy: () => true,
    checkOwner: () => Promise.resolve(),
    clock: timeLeft(600_000),
    late: new Set(),
    handedOff: new Set(),
    stop,
    fence: fenced().fence,
    ...given,
  });
  const call = (alias: string, signal = new AbortController().signal, refuseStopped: () => void = goesOn) => {
    const binding = root.manifest.tools?.find(tool => tool.alias === alias);
    if (!binding) {
      throw new Error("No such binding");
    }
    const recorded = reread(binding.target === "a/one" ? remote : own);
    return decorate(root, binding, recorded).execute({ n: 1 }, signal, refuseStopped);
  };
  return { ...world, call, decorate, stop };
}

const released = ({ leases }: Pick<Scripted, "leases">, times: number) => {
  expect(leases).toEqual({ acquired: times, released: times });
};

it("a call lists its source afresh, with its present credential, and runs the tool of that list over one lease", async () => {
  const world = calling(toolOf("a/one"));
  expect(await world.call("a_one")).toEqual({ from: "a/one", input: { n: 1 } });
  released(world, 1);
  world.answer("a", [toolOf("a/one", { execute: () => Promise.resolve({ from: "the next list" }) })]);
  expect(await world.call("again")).toEqual({ from: "the next list" });
  released(world, 2);
  world.rotate();
  await world.call("a_one");
  released(world, 3);
  const before = [`list ${at}`, `a/one ${at}`];
  expect(world.requests).toEqual([...before, ...before, `list ${renewed}`, `a/one ${renewed}`]);
});

it("a call whose source is replaced while it lists goes out on the new connection alone, once that was asked", async () => {
  const world = calling(toolOf("a/one"));
  world.answer("a", () => {
    world.rotate();
    return Promise.resolve([toolOf("a/one")]);
  });
  await expect(world.call("a_one")).resolves.toMatchObject({ from: "a/one" });
  expect(world.requests).toEqual([`list ${at}`, `list ${renewed}`, `a/one ${renewed}`]);
  released(world, 2);
});

const typed = (given: Partial<HostTool["contract"]>, tool: Partial<HostTool> = {}) => {
  const { contract } = toolOf("a/one");
  return toolOf("a/one", { driver: "http", ...tool, contract: { ...contract, ...given } });
};
const listing = { type: "object", required: ["a", "b"], default: 0 };

it.each<[string, readonly HostTool[]]>([
  ["is gone", []],
  ["takes another input", [typed({ input: { ...listing, required: ["b", "a"] } })]],
  ["has another driver", [typed({ input: listing }, { driver: "mcp" })]],
  ["says that it only reads", [typed({ input: listing }, { readOnly: true })]],
  ["is listed twice", [typed({ input: listing }), typed({ input: listing })]],
])("a tool that %s is not called", async (_, tools) => {
  const world = calling(typed({ input: listing }));
  world.answer("a", tools);
  await expect(world.call("a_one")).rejects.toStrictEqual(refusal);
  expect(world.requests).toEqual([`list ${at}`]);
  released(world, 1);
});

it.each<[string, Partial<HostTool["contract"]>]>([
  ["whose schema has its keys in another order", { input: { default: 0, required: ["a", "b"], type: "object" } }],
  ["whose description alone is another", { input: listing, description: "new" }],
])("a tool %s is the same", async (_, given) => {
  const world = calling(typed({ input: listing }));
  world.answer("a", [typed(given)]);
  await expect(world.call("a_one")).resolves.toMatchObject({ from: "a/one" });
});

it("a source that fails now says nothing of why", async () => {
  const world = calling(toolOf("a/one"));
  world.answer("a", () => Promise.reject(new ToolError("sentinel")));
  await expect(world.call("a_one")).rejects.toStrictEqual(refusal);
  released(world, 1);
});

it("a call that fails gives its lease back, and says what the tool did", async () => {
  const failed = new ToolError("no such ticket");
  const world = calling(toolOf("a/one", { execute: () => Promise.reject(failed) }));
  await expect(world.call("a_one")).rejects.toBe(failed);
  released(world, 1);
});

it("a call holds its lease until the tool has ended", async () => {
  const late = Promise.withResolvers<JsonObject>();
  const execute = vi.fn(() => late.promise);
  const world = calling(toolOf("a/one", { execute }));
  const called = world.call("a_one");
  await vi.waitFor(() => {
    expect(execute).toHaveBeenCalledOnce();
  });
  await new Promise(setImmediate);
  expect(world.leases).toEqual({ acquired: 1, released: 0 });
  late.resolve({ from: "late" });
  expect(await called).toEqual({ from: "late" });
  released(world, 1);
});

it("one binding of a tool can be revoked and another not", async () => {
  const policy: ToolPolicy = (caller, { alias }, { kind }) =>
    caller === root && kind === "host" && alias !== "a_one" && alias !== "own_read";
  const world = calling(toolOf("a/one"), { policy });
  await expect(world.call("a_one")).rejects.toStrictEqual(refusal);
  await expect(world.call("own_read")).rejects.toStrictEqual(refusal);
  expect(world.requests).toEqual([]);
  released(world, 0);
  await expect(world.call("again")).resolves.toMatchObject({ from: "a/one" });
});

it("a call that is stopped while its source lists keeps the lease until the list ends, and does not call", async () => {
  const late = Promise.withResolvers<HostTool[]>();
  const world = calling(toolOf("a/one"));
  world.answer("a", () => late.promise);
  const stopping = new AbortController();
  const called = world.call("a_one", stopping.signal);
  const ended = expect(called).rejects.toThrow("stopped by the test");
  await vi.waitFor(() => {
    expect(world.requests).toEqual([`list ${at}`]);
  });
  stopping.abort(new Error("stopped by the test"));
  await ended;
  await new Promise(setImmediate);
  expect(world.leases).toEqual({ acquired: 1, released: 0 });
  late.resolve([toolOf("a/one")]);
  await new Promise(setImmediate);
  expect(world.requests).toEqual([`list ${at}`]);
  released(world, 1);
});

it("a call whose source lists until it is stopped ends with its run's time, and gives its lease back", async () => {
  const world = calling(toolOf("a/one"));
  world.answer("a", async signal => {
    await once(signal, "abort");
    throw new Error("Stopped");
  });
  const running = new AbortController();
  const settled = vi.fn();
  world.call("a_one", running.signal).then(settled, settled);
  await vi.waitFor(() => {
    expect(world.requests).toEqual([`list ${at}`]);
  });
  const over = new Error("the run's time is over");
  running.abort(over);
  await new Promise(setImmediate);
  expect(settled.mock.calls).toEqual([[over]]);
  released(world, 1);
});

it.each([
  ["own_read", "its binding is revoked", 1, []],
  ["a_one", "its binding is revoked", 2, [`list ${at}`]],
])("a call by %s is refused when %s during check %d of the owner", async (alias, _, changing, requests) => {
  let checks = 0;
  let isRevoked = false;
  const execute = vi.fn<HostTool["execute"]>();
  const checkOwner = async () => {
    await new Promise(setImmediate);
    isRevoked ||= ++checks === changing;
  };
  const given = { policy: () => !isRevoked, checkOwner };
  const world = calling(toolOf("a/one"), given, toolOf("own/read", { execute }));
  await expect(world.call(alias)).rejects.toStrictEqual(refusal);
  expect(world.requests).toEqual(requests);
  expect(execute).not.toHaveBeenCalled();
  expect(world.leases.released).toBe(world.leases.acquired);
});

const sentinel = new ToolError("policy-sentinel");

it.each<[string, string, number, unknown, string[]]>([
  ["own_read", "an error", 1, sentinel, []],
  ["a_one", "an error", 2, sentinel, [`list ${at}`]],
])("a call by %s is refused when the policy throws %s as it is asked for time %d", async (...given) => {
  const [alias, , asked, thrown, requests] = given;
  const policy = vi.fn<ToolPolicy>(() => true);
  if (asked === 2) {
    policy.mockReturnValueOnce(true);
  }
  policy.mockThrowOnce(thrown);
  const execute = vi.fn<HostTool["execute"]>();
  const world = calling(toolOf("a/one"), { policy }, toolOf("own/read", { execute }));
  await expect(world.call(alias)).rejects.toStrictEqual(refusal);
  expect(policy).toHaveBeenCalledTimes(asked);
  expect(execute).not.toHaveBeenCalled();
  expect(world.requests).toEqual(requests);
  expect(world.leases.released).toBe(world.leases.acquired);
});

it.each([
  ["own_read", 1, []],
  ["a_one", 2, [`list ${at}`]],
])("a call by %s of a run that has another owner at check %d stops the run", async (alias, failing, requests) => {
  const lost = new Error("another execution owns the run");
  let checks = 0;
  const checkOwner = () => (++checks === failing ? Promise.reject(lost) : Promise.resolve());
  const execute = vi.fn<HostTool["execute"]>();
  const world = calling(toolOf("a/one"), { checkOwner }, toolOf("own/read", { execute }));
  await expect(world.call(alias)).rejects.toBe(lost);
  expect(world.stop.mock.calls).toEqual([[lost]]);
  expect(execute).not.toHaveBeenCalled();
  expect(world.requests).toEqual(requests);
  expect(world.leases.released).toBe(world.leases.acquired);
});

it("a change that finds its owner lost stops the run, also if its call is stopped before the library is asked", async () => {
  const own = toolOf("own/read");
  const ownerLost = new OwnerLostError("the run has another owner");
  const stopping = new AbortController();
  const checkOwner = async (signal: AbortSignal) => {
    await new Promise(setImmediate);
    signal.throwIfAborted();
  };
  const change = () => {
    stopping.abort(new Error("stopped by the test"));
    return Promise.reject(ownerLost);
  };
  const changes = { tools: [{ ...own, change }], held: () => [] };
  const world = calling(toolOf("a/one"), { checkOwner, changes, registered: new Map([["own/read", "change"]]) }, own);
  await expect(world.call("own_read", stopping.signal)).rejects.toThrow("stopped by the test");
  expect(world.stop.mock.calls).toEqual([[ownerLost]]);
});

/** The source, which tells when it is looked for among those that a lease holds. */
const lookedUp = (source: ToolSource, passing: (what: string) => void): ToolSource => ({
  list: signal => {
    passing("list");
    return source.list(signal);
  },
  get name() {
    passing("lookup");
    return source.name;
  },
});

const spots = [
  { alias: "own_read", during: "checkOwner", nth: 1, leases: 0, requests: [] },
  { alias: "own_read", during: "policy", nth: 1, leases: 0, requests: [] },
  { alias: "a_one", during: "checkOwner", nth: 1, leases: 0, requests: [] },
  { alias: "a_one", during: "policy", nth: 1, leases: 0, requests: [] },
  { alias: "a_one", during: "acquire", nth: 1, leases: 1, requests: [] },
  { alias: "a_one", during: "lookup", nth: 1, leases: 1, requests: [] },
  { alias: "a_one", during: "checkOwner", nth: 2, leases: 1, requests: [`list ${at}`] },
  { alias: "a_one", during: "policy", nth: 2, leases: 1, requests: [`list ${at}`] },
];

/** The policy is asked last before a call goes on, so that is where each way to end is tried. */
const ends = (during: string) =>
  during === "policy" ? ["is over", "is stopped", "goes on without its task"] : ["is over"];

it.each(spots.flatMap(spot => ends(spot.during).map(end => ({ ...spot, end }))))(
  "a call by $alias whose run $end during $during number $nth sends nothing more",
  async ({ alias, during, nth, leases, requests, end }) => {
    onTestFinished(runsTime.reset);
    const stopping = new AbortController();
    let isTaskOver = false;
    const asked: string[] = [];
    const passing = (what: string) => {
      asked.push(what);
      if (what !== during || asked.filter(one => one === what).length !== nth) {
        return;
      }
      if (end === "is over") {
        runsTime.block(600_000);
      } else if (end === "goes on without its task") {
        isTaskOver = true;
      } else {
        stopping.abort(new Error("stopped by the test"));
      }
    };
    const policy = () => {
      passing("policy");
      return true;
    };
    const checkOwner = () => {
      passing("checkOwner");
      return Promise.resolve();
    };
    const acquire = () => {
      passing("acquire");
      const lease = world.connections.acquire();
      return { ...lease, sources: lease.sources.map(source => lookedUp(source, passing)) };
    };
    const execute = vi.fn<HostTool["execute"]>();
    const given = { policy, checkOwner, acquire };
    const world = calling(toolOf("a/one"), given, toolOf("own/read", { execute }));
    const refuseStopped = () => {
      if (isTaskOver) {
        throw new Error("The time of the task is over");
      }
    };
    const why = {
      "is over": "The time of the run is over",
      "is stopped": "stopped by the test",
      "goes on without its task": "The time of the task is over",
    }[end];
    await expect(world.call(alias, stopping.signal, refuseStopped)).rejects.toThrow(why);
    expect(world.stop).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(world.requests).toEqual(requests);
    released(world, leases);
  },
);

it("a tool of the host's own is the one that it has now, if that is as it was recorded", async () => {
  const now = toolOf("own/read", { execute: () => Promise.resolve({ from: "now" }) });
  await expect(calling(toolOf("a/one"), { tools: [now] }).call("own_read")).resolves.toEqual({ from: "now" });
  const changed = toolOf("own/read", { readOnly: true });
  await expect(calling(toolOf("a/one"), { tools: [changed] }).call("own_read")).rejects.toStrictEqual(refusal);
  await expect(calling(toolOf("a/one"), { tools: [] }).call("own_read")).rejects.toStrictEqual(refusal);
});

it("a tool of the host's own that is not registered is not called, though it was recorded and is granted", async () => {
  const execute = vi.fn<HostTool["execute"]>();
  const policy = vi.fn<ToolPolicy>(() => true);
  const world = calling(toolOf("a/one"), { registered: localTools, policy }, toolOf("own/read", { execute }));
  await expect(world.call("own_read")).rejects.toStrictEqual(refusal);
  expect(execute).not.toHaveBeenCalled();
});

const { signal } = new AbortController();

const waits = testedWaits(
  () => 0,
  () => false,
);

it.each(waits.map(tool => [tool.contract.name, tool] as const))(
  "a call of %s is refused and runs nothing, though the server has it and grants it",
  async (name, tool) => {
    const ran = vi.fn(() => Promise.resolve({}));
    const caller = taskOf("root", [name]);
    const { connections } = scripted({});
    const terms = currentTerms(graphOf(caller), { tools: [tool], policy: () => true, connections });
    const given = {
      terms,
      tools: [{ ...tool, execute: ran }],
      changes: { tools: [{ ...tool, change: ran }], held: () => [] },
      registered: localTools,
      reach: reachOver(connections),
    };
    const callBy = (policy: ToolPolicy) => {
      const world = calling(toolOf("a/one"), { ...given, policy });
      return world.decorate(caller, { alias: "wait", target: name }, reread(tool)).execute({}, signal, goesOn);
    };
    await expect(callBy(() => true)).rejects.toStrictEqual(new ToolError("Only a run can wait, and this is none."));
    await expect(callBy(() => false)).rejects.toStrictEqual(refusal);
    expect(ran).not.toHaveBeenCalled();
  },
);

it("a run whose terms are for a private state reaches nothing of the server, whatever is granted", async () => {
  const tools = keyValueTools(inMemoryKeyValueStore());
  const reads = tools.map(tool => ({ ...tool, execute: vi.fn<HostTool["execute"]>() }));
  const change = vi.fn();
  const changes = {
    tools: changingTools.map(({ contract }) => ({ contract, driver: "host", change })),
    held: () => [],
  };
  const { connections, requests, leases } = scripted({ a: [toolOf("a/one")] });
  const checkOwner = vi.fn(() => Promise.resolve());
  const leasing = changingTools.filter(({ contract }) => contract.name.startsWith("lease/"));
  const own = [...tools, ...leasing, ...waits];
  const caller = taskOf("root", [...own.map(({ contract }) => contract.name), "a/one"]);
  const granting = { tools: own as HostTool[], policy: () => true, connections };
  const terms = currentTerms(graphOf(caller), granting, "private");
  const given = { terms, tools: reads, changes, reach: reachOver(connections), policy: () => true, checkOwner };
  const attempt = {
    clock: timeLeft(600_000),
    late: new Set<Promise<unknown>>(),
    handedOff: new Set<string>(),
    stop: vi.fn(),
    fence: fenced().fence,
  };
  const decorate = liveCalls({ ...given, ...attempt });
  const recorded = new Map(own.map(tool => [tool.contract.name, tool as HostTool]));
  const bindings = caller.manifest.tools ?? [];
  expect(bindings.map(({ target }) => target).sort()).toEqual([...localTools.keys(), "a/one"].sort());
  for (const binding of bindings) {
    const tool = reread(recorded.get(binding.target) ?? toolOf("a/one"));
    await expect(decorate(caller, binding, tool).execute({}, signal, goesOn)).rejects.toStrictEqual(refusal);
  }
  expect([...reads.flatMap(({ execute }) => execute.mock.calls), ...change.mock.calls]).toEqual([]);
  expect([requests, leases.acquired]).toEqual([[], 0]);
});

it("only the server's key-value store has what a run reads, and no call writes to it without its changes", async () => {
  const tools = keyValueTools(inMemoryKeyValueStore());
  const given = { namespace: "a", key: "b" };
  const caller = taskOf("root", ["kv/set", "kv/get"]);
  const { connections } = scripted({});
  const terms = currentTerms(graphOf(caller), { tools, policy: () => true, connections });
  const checkOwner = () => Promise.resolve();
  const attempt = { checkOwner, clock: timeLeft(600_000), stop: () => undefined, fence: fenced().fence };
  const reaching = {
    reach: reachOver(connections),
    late: new Set<Promise<unknown>>(),
    handedOff: new Set<string>(),
  };
  const decorate = liveCalls({ terms, tools, ...reaching, policy: () => true, ...attempt });
  const live = (name: string, input: JsonObject) => {
    const recorded = tools.find(({ contract }) => contract.name === name) ?? toolOf(name);
    return decorate(caller, { alias: "kv", target: name }, reread(recorded)).execute(input, signal, goesOn);
  };
  const nothing = await live("kv/get", given);
  await expect(live("kv/set", { ...given, value: 1 })).rejects.toStrictEqual(refusal);
  expect(await live("kv/get", given)).toEqual(nothing);
  await tools.find(({ contract }) => contract.name === "kv/set")?.execute({ ...given, value: 1 }, signal);
  expect(await live("kv/get", given)).not.toEqual(nothing);
});

/** What a call did by the time all that was due has run. */
async function afterTurn(reply: Promise<unknown>) {
  const settled = vi.fn();
  reply.then(settled, settled);
  await new Promise(resolve => setImmediate(resolve));
  return settled;
}

const stopped = new Error("the run was cancelled");

it.each([
  { when: "as its owner is first checked", nth: 1, requests: [] },
  { when: "as its source lists", nth: undefined, requests: [`list ${at}`] },
  { when: "as its owner is checked again", nth: 2, requests: [`list ${at}`] },
])("a call whose gate closes $when does nothing more, and fails only once it is stopped", async ({ nth, requests }) => {
  const { fence, close } = fenced();
  let checks = 0;
  const checkOwner = async () => {
    checks += 1;
    await (checks === nth && close());
  };
  const execute = vi.fn(() => Promise.resolve({}));
  const world = calling(toolOf("a/one", { execute }), { fence, checkOwner });
  world.answer("a", async () => {
    await (nth === undefined && close());
    return [toolOf("a/one", { execute })];
  });
  const signal = new AbortController();
  const settled = await afterTurn(world.call("a_one", signal.signal));
  expect(settled).not.toHaveBeenCalled();
  expect(world.requests).toEqual(requests);
  // It holds nothing while it waits.
  expect(world.leases.released).toBe(world.leases.acquired);
  signal.abort(stopped);
  await new Promise(resolve => setImmediate(resolve));
  expect(settled.mock.calls).toEqual([[stopped]]);
  expect(execute).not.toHaveBeenCalled();
  expect(world.stop).not.toHaveBeenCalled();
});

it("a call of the server's own tool does nothing once its gate is closed", async () => {
  const { fence, close } = fenced();
  const execute = vi.fn(() => Promise.resolve({}));
  const world = calling(toolOf("a/one"), { fence }, toolOf("own/read", { execute }));
  await close();
  expect(await afterTurn(world.call("own_read"))).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
});

it("a call that finds the request itself closes the gate for all others, and does not stop the run", async () => {
  const { fence } = fenced();
  const checkOwner = vi.fn(() => Promise.reject(new CancellationRequestedError("asked")));
  const world = calling(toolOf("a/one"), { fence, checkOwner });
  expect(await afterTurn(world.call("a_one"))).not.toHaveBeenCalled();
  expect(fence.refuse).toThrow(CancellationRequestedError);
  expect(fence.decided.aborted).toBe(false);
  expect(world.stop).not.toHaveBeenCalled();
});

it("a call that began before its gate closed answers", async () => {
  const { fence, close } = fenced();
  const answer = Promise.withResolvers<JsonObject>();
  const execute = vi.fn(() => answer.promise);
  const world = calling(toolOf("a/one", { execute }), { fence });
  const reply = world.call("a_one");
  await vi.waitFor(() => {
    expect(execute).toHaveBeenCalledOnce();
  });
  await close();
  answer.resolve({ sent: true });
  await expect(reply).resolves.toEqual({ sent: true });
});
