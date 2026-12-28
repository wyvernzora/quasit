import { setImmediate } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import {
  codes,
  createEngine,
  inMemoryCatalog,
  QuasitError,
  type TaskRevision,
  type TaskDriver,
  type HostTool,
  type Invocation,
  type JsonObject,
  type ToolBinding,
} from "@quasit/core";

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

type Handler = (name: string, invocation: Invocation, data: JsonObject, artifact: JsonObject) => Promise<JsonObject>;

function driver(run: Handler) {
  const open = vi.fn<TaskDriver["open"]>((artifact, contract, invocation) =>
    Promise.resolve({
      run: data => run(contract.name, invocation, data, artifact.payload),
      dispose: () => Promise.resolve(),
    }),
  );
  return { open, versions: [1], close: () => Promise.resolve() };
}

it("exposes only local aliases and keeps a classifier separate from a privileged writer", async () => {
  const write = vi.fn((args: JsonObject) => Promise.resolve(args));
  const writer = host("tickets/write", write);
  const root = task("route", [
    { alias: "classify", target: "classifier" },
    { alias: "save", target: "writer" },
  ]);
  const tasks = inMemoryCatalog([
    root,
    task("classifier", [read]),
    task("writer", [{ alias: "commit", target: "tickets/write" }]),
  ]);
  let expired: Invocation | undefined;
  const fake = driver(async (name, invocation, data) => {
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
  });
  const engine = createEngine({
    tasks,
    drivers: { fake },
    tools: [host(read.target), writer],
    policy: (caller, binding) => binding.target !== "tickets/write" || caller.manifest.name === "writer",
  });
  expect((await engine.invoke("route", input)).output).toEqual(input);
  expect(write).toHaveBeenCalledExactlyOnceWith(input, expect.any(AbortSignal));
  expect(fake.open).toHaveBeenCalledTimes(3);
  await engine.close();
});

it("authorizes each edge, even when the target is already bound to another caller", async () => {
  const root = task("root", [read, { alias: "nested", target: "other" }]);
  const tasks = inMemoryCatalog([root, task("other", [read])]);
  const fake = driver(() => Promise.resolve(input));
  const options = { tasks, drivers: { fake }, tools: [host(read.target)] };
  for (const engine of [
    createEngine(options),
    createEngine({ ...options, policy: caller => caller.manifest.name === "root" }),
  ]) {
    await expect(engine.invoke("root", input)).rejects.toMatchObject({ code: codes.tool });
    expect(fake.open).not.toHaveBeenCalled();
    await engine.close();
  }
});

it("preflights missing, ambiguous, cyclic and incompatible bindings before dispatch", async () => {
  const fake = driver(() => Promise.resolve(input));
  const missing = { ...read, target: "missing" };
  const incompatible = { ...read, expected: { input: schema, output: { type: "object" } } };
  const target = task(read.target);
  const cases: [TaskRevision[], HostTool[], QuasitError["code"]][] = [
    [[task("root", [missing])], [], codes.unavailable],
    [[task("root", [read]), target], [host(read.target)], codes.unavailable],
    [[task("root", [read, read]), target], [], codes.invalid],
    [[task("root", [{ ...read, alias: "submit_response" }]), target], [], codes.invalid],
    [[task("root", [{ ...read, revision: "old" }]), target], [], codes.invalid],
    [[task("root", [{ ...read, revision: "v1" }])], [host(read.target)], codes.invalid],
    [[task("root", [incompatible]), target], [], codes.invalid],
    [[task("root", [incompatible])], [host(read.target)], codes.invalid],
    [[task("root", [read]), task(read.target, [{ alias: "back", target: "root" }])], [], codes.invalid],
  ];
  for (const [revisions, tools, code] of cases) {
    const engine = createEngine({ tasks: inMemoryCatalog(revisions), drivers: { fake }, tools, policy: () => true });
    await expect(engine.invoke("root", input)).rejects.toMatchObject({ code });
    await engine.close();
  }
  expect(fake.open).not.toHaveBeenCalled();
});

it("checks arguments and results and shields host exceptions from the caller", async () => {
  const execute = vi
    .fn<HostTool["execute"]>()
    .mockResolvedValueOnce({ id: "42" })
    .mockRejectedValueOnce(new Error("private"));
  const fake = driver(async (_, { call, tools }) => {
    const descriptor = tools[0];
    if (descriptor) {
      descriptor.input.additionalProperties = true;
    }
    await expect(call("lookup", { ...input, extra: true })).rejects.toMatchObject({ code: codes.invalid });
    expect(execute).not.toHaveBeenCalled();
    await expect(call("lookup", input)).rejects.toMatchObject({ code: codes.invalid });
    await expect(call("lookup", input)).rejects.toMatchObject({ code: codes.tool, message: "Tool failed: lookup" });
    return input;
  });
  const engine = createEngine({
    tasks: inMemoryCatalog([task("root", [read])]),
    drivers: { fake },
    tools: [host(read.target, execute)],
    policy: () => true,
  });
  await engine.invoke("root", input);
  expect(execute).toHaveBeenCalledTimes(2);
  await engine.close();
});

it("swaps a host implementation for a task and pins nested revisions until the next run", async () => {
  const root = task("root", [read]);
  const revisions = [root, task(read.target)];
  const fake = driver((name, { call }, data, artifact) => {
    if (name !== "root") {
      return Promise.resolve({ id: artifact.revision === "v1" ? 1 : 2 });
    }
    revisions[1] = task(read.target, [], "v2");
    return call("lookup", data);
  });
  const engine = createEngine({ tasks: inMemoryCatalog(revisions), drivers: { fake }, policy: () => true });
  expect((await engine.invoke("root", input)).output).toEqual({ id: 1 });
  expect((await engine.invoke("root", input)).output).toEqual({ id: 2 });
  await engine.close();
  const stub = createEngine({
    tasks: inMemoryCatalog([root]),
    tools: [host(read.target)],
    policy: () => true,
    drivers: { fake: driver((_, { call }, data) => call("lookup", data)) },
  });
  expect((await stub.invoke("root", input)).output).toEqual(input);
  await stub.close();
});

it("rejects invalid nested arguments before open and never hands an invalid child result to its caller", async () => {
  const tasks = inMemoryCatalog([task("root", [read]), task(read.target)]);
  const fake = driver(async (name, invocation) => {
    if (name !== "root") {
      return { id: "invalid" };
    }
    await expect(invocation.call("lookup", {})).rejects.toMatchObject({ code: codes.invalid });
    expect(fake.open).toHaveBeenCalledTimes(1);
    await expect(invocation.call("lookup", input)).rejects.toMatchObject({ code: codes.invalid });
    return input;
  });
  const engine = createEngine({ tasks, drivers: { fake }, policy: () => true });
  await engine.invoke("root", input);
  expect(fake.open).toHaveBeenCalledTimes(2);
  await engine.close();
});

it("revokes and drains unawaited calls before resolving the parent", async () => {
  let pending: Promise<JsonObject> | undefined;
  const fake = driver((_, invocation) => {
    pending = invocation.call("lookup", input);
    return Promise.resolve(input);
  });
  const revoked = Promise.withResolvers<undefined>();
  const cleanup = Promise.withResolvers<JsonObject>();
  const operation = host(read.target, (_, signal) => {
    signal.addEventListener("abort", () => {
      revoked.resolve(undefined);
    });
    return cleanup.promise;
  });
  const engine = createEngine({
    tasks: inMemoryCatalog([task("root", [read])]),
    drivers: { fake },
    tools: [operation],
    policy: () => true,
  });
  const finished = vi.fn();
  const running = engine.invoke("root", input).finally(finished);
  await revoked.promise;
  await setImmediate();
  expect(finished).not.toHaveBeenCalled();
  cleanup.resolve(input);
  expect((await running).output).toEqual(input);
  await expect(pending).rejects.toMatchObject({ code: codes.cancelled });
  await engine.close();
});

it("only passes typed failure codes across the child driver boundary", async () => {
  const child = task(read.target);
  const tasks = inMemoryCatalog([task("root", [read]), { ...child, manifest: { ...child.manifest, driver: "child" } }]);
  const nested = driver(vi.fn<Handler>().mockRejectedValue("private run detail"));
  nested.open.mockRejectedValueOnce(new Error("private open detail"));
  nested.open.mockRejectedValueOnce(
    new QuasitError(codes.busy, "private reason", { cause: new Error("private cause") }),
  );
  const fake = driver(async (_, invocation) => {
    for (const code of [codes.internal, codes.busy, codes.internal]) {
      const result = await invocation.call("lookup", input).catch((error: unknown) => error);
      expect(result).toBeInstanceOf(QuasitError);
      expect(result).toMatchObject({ code, message: "Task failed: lookup" });
      expect(result).not.toHaveProperty("cause");
    }
    return input;
  });
  const engine = createEngine({ tasks, drivers: { fake, child: nested }, policy: () => true });
  expect((await engine.invoke("root", input)).output).toEqual(input);
  await engine.close();
});

it("keeps policy and driver descriptors isolated from each other and later runs", async () => {
  const fake = driver(async (_, { tools, call }) => {
    const contract = tools[0];
    expect(contract?.input).toEqual(schema);
    if (contract) {
      contract.input.additionalProperties = true;
    }
    return call("lookup", input);
  });
  const engine = createEngine({
    tasks: inMemoryCatalog([task("root", [read])]),
    drivers: { fake },
    tools: [host(read.target)],
    policy: (_, __, target) => {
      expect(target.contract.input).toEqual(schema);
      target.contract.input.type = "string";
      return true;
    },
  });
  await engine.invoke("root", input);
  await engine.invoke("root", input);
  await engine.close();
});

it("cancels a running child and waits for it when the parent returns without awaiting its call", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const finish = Promise.withResolvers<JsonObject>();
  let pending: Promise<JsonObject> | undefined;
  const fake = driver(async (name, invocation) => {
    if (name !== "root") {
      started.resolve(invocation.signal);
      return finish.promise;
    }
    pending = invocation.call("lookup", input);
    await started.promise;
    return input;
  });
  const engine = createEngine({
    tasks: inMemoryCatalog([task("root", [read]), task(read.target)]),
    drivers: { fake },
    policy: () => true,
  });
  const settled = vi.fn();
  const running = engine.invoke("root", input).finally(settled);
  const childSignal = await started.promise;
  await setImmediate();
  expect(childSignal.aborted).toBe(true);
  expect(settled).not.toHaveBeenCalled();
  finish.resolve(input);
  expect((await running).output).toEqual(input);
  await expect(pending).rejects.toMatchObject({ code: codes.cancelled });
  await engine.close();
});
