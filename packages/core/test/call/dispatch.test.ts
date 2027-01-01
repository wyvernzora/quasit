import { setImmediate } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import {
  codes,
  evaluateRun,
  inMemoryCatalog,
  QuasitError,
  type TaskRevision,
  type TaskDriver,
  type HostTool,
  type Invocation,
  type JsonObject,
  type ToolBinding,
} from "@quasit/core";

import { attempt, ending, memoryJournal, outline, type World } from "../support/journal.js";
import { callOf, callsOf, positionsWith } from "../support/recording/observations.js";

const schema = {
  type: "object",
  properties: { id: { type: "integer" } },
  required: ["id"],
  additionalProperties: false,
};
const expected = { input: schema, output: schema };
const read = { alias: "lookup", target: "policy/read", expected };
const input = { id: 42 };

function task(name: string, tools: ToolBinding[] = [], revision = "v1"): TaskRevision {
  return {
    revision,
    manifest: { name, description: name, driver: "fake", tools, ...expected },
    artifact: { version: 1, payload: { revision } },
  };
}

function host(name: string, execute: HostTool["execute"] = args => Promise.resolve(args)): HostTool {
  return { contract: { name, description: "host", ...expected }, execute };
}

type Handler = (name: string, invocation: Invocation, data: JsonObject) => Promise<JsonObject>;

/** Start an evaluation of the first of these tasks, each of which `run` runs, told its name. */
function start(revisions: TaskRevision[], run: Handler, host: Partial<World> = {}) {
  const names = revisions.map(({ manifest }) => manifest.name);
  const handlers = Object.fromEntries(
    names.map(name => [name, (invocation: Invocation, data: JsonObject) => run(name, invocation, data)]),
  );
  const [root = ""] = names;
  return attempt({ revisions, handlers, ...host }, [], { task: root, input });
}

/** The same to the end of all of it. */
async function evaluate(revisions: TaskRevision[], run: Handler, host: Partial<World> = {}) {
  const { result, settled, journal, opened } = start(revisions, run, host);
  const ended = await ending(result);
  await settled;
  return { ended, opened, records: journal.records };
}

/** How each call of `target` is recorded: what it was given and how it ended. */
const exchanges = (records: Parameters<typeof callsOf>[0], target: string) =>
  callsOf(records, target).map(({ issue, answer }) => ({ input: issue.body.input, ...answer?.body }));

it("exposes only local aliases and keeps a classifier separate from a privileged writer", async () => {
  const write = vi.fn((args: JsonObject) => Promise.resolve(args));
  const writer = host("tickets/write", write);
  const root = task("route", [
    { alias: "classify", target: "classifier" },
    { alias: "save", target: "writer" },
  ]);
  const revisions = [root, task("classifier", [read]), task("writer", [{ alias: "commit", target: "tickets/write" }])];
  let expired: Invocation | undefined;
  const run: Handler = async (name, invocation, data) => {
    const { call, tools } = invocation;
    if (name === "route") {
      expect(tools.map(t => t.name)).toEqual(["classify", "save"]);
      const result = await call("classify", data);
      await expect(expired?.call("lookup", data)).rejects.toMatchObject({ code: codes.tool });
      return call("save", result);
    }
    if (name === "classifier") {
      expired = invocation;
      expect(tools).toEqual([{ name: "lookup", description: "host", ...expected }]);
      for (const alias of ["save", "commit", "tickets/write", "policy/read", "constructor"]) {
        await expect(call(alias, data)).rejects.toMatchObject({ code: codes.tool });
      }
      await expect(call("lookup", { ...data, caller: "writer" })).rejects.toMatchObject({ code: codes.invalid });
      expect(write).not.toHaveBeenCalled();
      return call("lookup", data);
    }
    expect(tools.map(t => t.name)).toEqual(["commit"]);
    return call("commit", data);
  };
  const { ended, opened, records } = await evaluate(revisions, run, {
    tools: [host(read.target), writer],
    policy: (caller, binding) => binding.target !== "tickets/write" || caller.manifest.name === "writer",
  });
  expect(ended).toEqual(input);
  expect(write).toHaveBeenCalledExactlyOnceWith(input, expect.any(AbortSignal));
  expect(opened).toEqual(["route", "classifier", "writer"]);
  expect(exchanges(records, "tickets/write")).toMatchObject([{ input, status: "succeeded", output: input }]);
  // A call that was not granted has no place in the journal, and one that breaks the contract has its failure.
  expect(callsOf(records).map(({ issue }) => issue.step.subject.target)).toEqual([
    "route",
    "classifier",
    "policy/read",
    "policy/read",
    "writer",
    "tickets/write",
  ]);
});

it("authorizes each edge, even when the target is already bound to another caller", async () => {
  const revisions = [task("root", [read, { alias: "nested", target: "other" }]), task("other", [read])];
  const tools = [host(read.target)];
  const policy = (caller: TaskRevision) => caller.manifest.name === "root";
  const { ended, opened, records } = await evaluate(revisions, () => Promise.resolve(input), { tools, policy });
  expect(ended).toMatchObject({ code: codes.tool });
  expect(opened).toEqual([]);
  expect(outline(records)).toEqual(["0 open 0", "1 close 0 failed"]);
});

it("grants nothing without a policy", async () => {
  const open = vi.fn();
  const fake = { versions: [1], open, close: () => Promise.resolve() };
  const host = { tasks: inMemoryCatalog([task("root", [read]), task(read.target)]), drivers: { fake } };
  const { result } = evaluateRun(host, { task: "root", input }, memoryJournal());
  await expect(result).rejects.toMatchObject({ code: codes.tool });
  expect(open).not.toHaveBeenCalled();
});

it("refuses repeated, reserved and incompatible bindings before dispatch", async () => {
  const incompatible = { ...read, expected: { input: schema, output: { type: "object" } } };
  const target = task(read.target);
  const cases: [TaskRevision[], HostTool[], QuasitError["code"]][] = [
    [[task("root", [read, read]), target], [], codes.invalid],
    [[task("root", [{ ...read, alias: "submit_response" }]), target], [], codes.invalid],
    [[task("root", [{ ...read, revision: "v1" }])], [host(read.target)], codes.invalid],
    [[task("root", [incompatible]), target], [], codes.invalid],
    [[task("root", [incompatible])], [host(read.target)], codes.invalid],
  ];
  for (const [revisions, tools, code] of cases) {
    const { ended, opened, records } = await evaluate(revisions, () => Promise.resolve(input), { tools });
    expect(ended).toMatchObject({ code });
    expect(opened).toEqual([]);
    expect(outline(records)).toEqual(["0 open 0", "1 close 0 failed"]);
  }
});

it("checks arguments and results and shields host exceptions from the caller", async () => {
  const execute = vi
    .fn<HostTool["execute"]>()
    .mockResolvedValueOnce({ id: "42" })
    .mockRejectedValueOnce(new Error("private"));
  const run: Handler = async (_, { call, tools }) => {
    const descriptor = tools[0];
    if (descriptor) {
      descriptor.input.additionalProperties = true;
    }
    await expect(call("lookup", { ...input, extra: true })).rejects.toMatchObject({ code: codes.invalid });
    expect(execute).not.toHaveBeenCalled();
    await expect(call("lookup", input)).rejects.toMatchObject({ code: codes.invalid });
    await expect(call("lookup", input)).rejects.toMatchObject({ code: codes.tool, message: "Tool failed: lookup" });
    return input;
  };
  const { ended, records } = await evaluate([task("root", [read])], run, { tools: [host(read.target, execute)] });
  expect(ended).toEqual(input);
  expect(execute).toHaveBeenCalledTimes(2);
  const failed = { status: "failed", error: codes.invalid };
  expect(exchanges(records, read.target)).toMatchObject([
    { input: { ...input, extra: true }, ...failed, message: "Invalid arguments for lookup", chargedBytes: 0 },
    { input, ...failed, message: "Invalid result from lookup", chargedBytes: 11 },
    { input, status: "failed", error: codes.tool, message: "Tool failed: lookup", chargedBytes: 0 },
  ]);
  expect(positionsWith(records, "private")).toEqual([]);
});

it("swaps a host implementation for a task and pins nested revisions until the next run", async () => {
  const root = task("root", [read]);
  const revisions = [root, task(read.target)];
  const fake: TaskDriver = {
    versions: [1],
    open: ({ payload }, { name }, { call, drained }) => {
      const run = (data: JsonObject) => {
        if (name !== "root") {
          return Promise.resolve({ id: payload.revision === "v1" ? 1 : 2 });
        }
        revisions[1] = task(read.target, [], "v2");
        const reply = call("lookup", data);
        drained?.();
        return reply;
      };
      return Promise.resolve({ run, dispose: () => Promise.resolve() });
    },
    close: () => Promise.resolve(),
  };
  const unused: Handler = () => Promise.reject(new Error("The other driver runs it"));
  const first = await evaluate(revisions, unused, { drivers: { fake } });
  const second = await evaluate(revisions, unused, { drivers: { fake } });
  expect([first.ended, second.ended]).toEqual([{ id: 1 }, { id: 2 }]);
  const ran = [first, second].map(({ records }) => callOf(records, read.target).issue?.step.subject.revision);
  expect(ran).toEqual(["v1", "v2"]);
  const stub = await evaluate([root], (_, { call }, data) => call("lookup", data), { tools: [host(read.target)] });
  expect(stub.ended).toEqual(input);
});

it("rejects invalid nested arguments before open and never hands an invalid child result to its caller", async () => {
  const openedBefore: number[] = [];
  const run: Handler = async (name, { call }) => {
    if (name !== "root") {
      return { id: "invalid" };
    }
    await expect(call("lookup", {})).rejects.toMatchObject({ code: codes.invalid });
    openedBefore.push(running.opened.length);
    await expect(call("lookup", input)).rejects.toMatchObject({ code: codes.invalid });
    return input;
  };
  const running = start([task("root", [read]), task(read.target)], run);
  await expect(running.result).resolves.toEqual(input);
  expect(openedBefore).toEqual([1]);
  expect(running.opened).toEqual(["root", read.target]);
  const failed = { status: "failed", error: codes.invalid, message: "Task failed: lookup" };
  expect(exchanges(running.journal.records, read.target)).toMatchObject([
    { input: {}, ...failed },
    { input, ...failed },
  ]);
  expect(positionsWith(running.journal.records, '"id":"invalid"')).toEqual([]);
});

it("revokes and drains unawaited calls before resolving the parent", async () => {
  let pending: Promise<unknown> = Promise.resolve();
  const entered = Promise.withResolvers<undefined>();
  const revoked = Promise.withResolvers<undefined>();
  const cleanup = Promise.withResolvers<JsonObject>();
  const operation = host(read.target, (_, signal) => {
    entered.resolve(undefined);
    signal.addEventListener("abort", () => {
      revoked.resolve(undefined);
    });
    return cleanup.promise;
  });
  const run: Handler = async (_, { call }) => {
    pending = call("lookup", input).catch((error: unknown) => error);
    await entered.promise;
    return input;
  };
  const { result, journal } = start([task("root", [read])], run, { tools: [operation] });
  const finished = vi.fn();
  void result.then(finished);
  await revoked.promise;
  await setImmediate();
  expect(finished).not.toHaveBeenCalled();
  cleanup.resolve(input);
  expect(await result).toEqual(input);
  expect(await pending).toMatchObject({ code: codes.cancelled });
  // What the tool answered after its caller had returned is no outcome of the call.
  expect(exchanges(journal.records, read.target)).toMatchObject([{ status: "cancelled", error: codes.cancelled }]);
});

it("only passes typed failure codes across the child driver boundary", async () => {
  const child = task(read.target);
  const revisions = [task("root", [read]), { ...child, manifest: { ...child.manifest, driver: "child" } }];
  const execution = { run: vi.fn().mockRejectedValue("private run detail"), dispose: () => Promise.resolve() };
  const open = vi.fn<TaskDriver["open"]>(() => Promise.resolve(execution));
  open.mockRejectedValueOnce(new Error("private open detail"));
  open.mockRejectedValueOnce(new QuasitError(codes.busy, "private reason", { cause: new Error("private cause") }));
  const expectedCodes = [codes.internal, codes.busy, codes.internal];
  const run: Handler = async (_, invocation) => {
    for (const code of expectedCodes) {
      const result = await invocation.call("lookup", input).catch((error: unknown) => error);
      expect(result).toBeInstanceOf(QuasitError);
      expect(result).toMatchObject({ code, message: "Task failed: lookup" });
      expect(result).not.toHaveProperty("cause");
    }
    return input;
  };
  const nested = { versions: [1], open, close: () => Promise.resolve() };
  const { ended, records } = await evaluate(revisions, run, { drivers: { child: nested } });
  expect(ended).toEqual(input);
  expect(exchanges(records, read.target)).toMatchObject(
    expectedCodes.map(error => ({ input, status: "failed", error, message: "Task failed: lookup" })),
  );
  expect(positionsWith(records, "private")).toEqual([]);
});

it("keeps policy and driver descriptors isolated from each other and later runs", async () => {
  const described: unknown[] = [];
  const run: Handler = async (_, { tools, call }) => {
    const contract = tools[0];
    described.push(structuredClone(contract?.input));
    if (contract) {
      contract.input.additionalProperties = true;
    }
    return call("lookup", input);
  };
  const policed: unknown[] = [];
  const policy: NonNullable<World["policy"]> = (_, __, target) => {
    policed.push(structuredClone(target.contract.input));
    target.contract.input.type = "string";
    return true;
  };
  const revisions = [task("root", [read])];
  const shared = { tasks: inMemoryCatalog(revisions), tools: [host(read.target)], policy };
  expect((await evaluate(revisions, run, shared)).ended).toEqual(input);
  expect((await evaluate(revisions, run, shared)).ended).toEqual(input);
  expect(described).toEqual([schema, schema]);
  expect(policed).toEqual([schema, schema]);
});

it("cancels a running child and waits for it when the parent returns without awaiting its call", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const finish = Promise.withResolvers<JsonObject>();
  let pending: Promise<unknown> = Promise.resolve();
  const run: Handler = async (name, invocation) => {
    if (name !== "root") {
      started.resolve(invocation.signal);
      return finish.promise;
    }
    pending = invocation.call("lookup", input).catch((error: unknown) => error);
    await started.promise;
    return input;
  };
  const { result, journal } = start([task("root", [read]), task(read.target)], run);
  const finished = vi.fn();
  void result.then(finished);
  const childSignal = await started.promise;
  await setImmediate();
  expect(childSignal.aborted).toBe(true);
  expect(finished).not.toHaveBeenCalled();
  finish.resolve(input);
  expect(await result).toEqual(input);
  expect(await pending).toMatchObject({ code: codes.cancelled });
  expect(exchanges(journal.records, read.target)).toMatchObject([{ status: "cancelled", error: codes.cancelled }]);
});
