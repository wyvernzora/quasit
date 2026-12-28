import { afterEach, expect, it, vi } from "vitest";

import {
  codes,
  createEngine,
  inMemoryCatalog,
  inMemoryRunStore,
  type HostTool,
  type Invocation,
  type JsonObject,
  type TaskLimits,
  type TaskRevision,
  type TaskDriver,
  type ToolBinding,
  type ToolSource,
} from "@quasit/core";

import { failure } from "../support/run-failure.js";

afterEach(() => {
  vi.useRealTimers();
});

const schema = { type: "object" };
const secret = "https://user:hunter2@tickets.example";

function task(name: string, tools: ToolBinding[] = [], limits: Partial<TaskLimits> = {}): TaskRevision {
  return {
    revision: "v1",
    manifest: { name, description: name, driver: "fake", input: schema, output: schema, tools, limits },
    artifact: { version: 1, payload: {} },
  };
}

function host(name: string, extra: Partial<HostTool> = {}): HostTool {
  return { contract: { name, description: name, input: schema, output: schema }, execute: echo, ...extra };
}

function echo(input: JsonObject) {
  return Promise.resolve({ echoed: input });
}

function source(name: string, list: ToolSource["list"]) {
  return { name, list: vi.fn(list) };
}

type Handler = (name: string, invocation: Invocation) => Promise<JsonObject>;

function setup(revisions: TaskRevision[], sources: ToolSource[], run: Handler = () => Promise.resolve({})) {
  const store = inMemoryRunStore();
  const open = vi.fn<TaskDriver["open"]>((_, { name }, invocation) =>
    Promise.resolve({ run: () => run(name, invocation), dispose: () => Promise.resolve() }),
  );
  const engine = createEngine({
    tasks: inMemoryCatalog(revisions),
    drivers: { fake: { versions: [1], open, close: () => Promise.resolve() } },
    tools: [host("storage/write")],
    sources,
    policy: () => true,
    history: { store },
  });
  return { engine, store, open };
}

const search = { alias: "search", target: "tickets-api/search" };
const nested = [task("root", [{ alias: "child", target: "child" }], { maxToolCalls: 2 }), task("child", [search])];

it("asks a needed source once per run and binds its tool for a nested task", async () => {
  const tickets = source("tickets-api", () => Promise.resolve([host("tickets-api/search")]));
  const { engine } = setup(nested, [tickets], (name, { call }) =>
    name === "root" ? call("child", {}) : call("search", { id: 7 }),
  );
  for (let run = 1; run <= 2; run++) {
    await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: { echoed: { id: 7 } } });
    expect(tickets.list).toHaveBeenCalledTimes(run);
  }
  expect(tickets.list.mock.calls[0]?.[0]).toBeInstanceOf(AbortSignal);
  await engine.close();
});

it("records a failing source as an unavailable run without its error text", async () => {
  const broken = source("tickets-api", () => Promise.reject(new Error(secret)));
  const idle = source("policy", () => Promise.resolve([]));
  const { engine, store, open } = setup(nested, [broken, idle]);
  const error = await failure(engine.invoke("root", {}));
  await engine.close();
  expect(error.code).toBe(codes.unavailable);
  expect(error.runId).toMatch(/^[0-9a-f-]{36}$/);
  const trace = await store.read(error.runId);
  expect(trace).toMatchObject({ task: "root", status: "failed" });
  expect(trace?.events.at(-1)).toMatchObject({ type: "ended", error: codes.unavailable });
  for (const text of [error.message, String(error.cause), JSON.stringify(error), JSON.stringify(trace)]) {
    expect(text).not.toContain("hunter2");
  }
  expect(broken.list).toHaveBeenCalledOnce();
  expect(idle.list).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it("never asks a source that the root's graph does not name", async () => {
  const broken = source("tickets-api", () => Promise.reject(new Error(secret)));
  const revisions = [task("plain", [{ alias: "write", target: "storage/write" }]), ...nested];
  const { engine } = setup(revisions, [broken], (_, { call }) => call("write", { ok: true }));
  await expect(engine.invoke("plain", {})).resolves.toMatchObject({ output: { echoed: { ok: true } } });
  await engine.close();
  expect(broken.list).not.toHaveBeenCalled();
});

it.each([
  ["outside its namespace", [host("tickets-api/search"), host("policy/read")]],
  ["duplicated", [host("tickets-api/search"), host("tickets-api/search")]],
  ["malformed", [host("tickets-api/search", { execute: "nope" } as unknown as HostTool)]],
  ["not a list", { tools: [] }],
])("fails the run when a listed tool is %s", async (_, listed) => {
  const tickets = source("tickets-api", () => Promise.resolve(listed as readonly HostTool[]));
  const { engine, open } = setup(nested, [tickets]);
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.unavailable });
  await engine.close();
  expect(open).not.toHaveBeenCalled();
});

it("ends a run whose source never settles at its deadline", async () => {
  vi.useFakeTimers();
  const asked = Promise.withResolvers<AbortSignal>();
  const stuck = source("tickets-api", signal => {
    asked.resolve(signal);
    return new Promise(() => undefined);
  });
  const { engine, store } = setup([task("child", [search], { timeoutMs: 50 })], [stuck]);
  const running = failure(engine.invoke("child", {}));
  const signal = await asked.promise;
  await vi.advanceTimersByTimeAsync(50);
  const error = await running;
  expect(error.code).toBe(codes.timeout);
  expect(signal.aborted).toBe(true);
  await engine.close();
  expect(await store.read(error.runId)).toMatchObject({ status: "failed" });
});

it("aborts the signal passed to a pending source when the run is cancelled", async () => {
  const asked = Promise.withResolvers<AbortSignal>();
  const stuck = source("tickets-api", signal => {
    asked.resolve(signal);
    return new Promise(() => undefined);
  });
  const { engine, store } = setup(nested, [stuck]);
  const controller = new AbortController();
  const running = failure(engine.invoke("root", {}, { signal: controller.signal }));
  const signal = await asked.promise;
  expect(signal.aborted).toBe(false);
  controller.abort(secret);
  const error = await running;
  expect(error.code).toBe(codes.cancelled);
  expect(signal.aborted).toBe(true);
  await engine.close();
  expect(await store.read(error.runId)).toMatchObject({ status: "cancelled" });
});

it("binds a listed tool under the foreign tier it declares", async () => {
  const input = { type: "object", $defs: { id: { type: "integer" } }, properties: { id: { $ref: "#/$defs/id" } } };
  const contract = { name: "tickets-api/search", description: "Search", input, output: schema };
  const tickets = source("tickets-api", () => Promise.resolve([{ contract, schemaTier: "foreign", execute: echo }]));
  const { engine } = setup([task("child", [search])], [tickets], async (_, { call, tools }) => {
    expect(tools).toEqual([{ ...contract, name: "search", schemaTier: "foreign" }]);
    await expect(call("search", { id: "7" })).rejects.toMatchObject({ code: codes.invalid });
    return call("search", { id: 7 });
  });
  await expect(engine.invoke("child", {})).resolves.toMatchObject({ output: { echoed: { id: 7 } } });
  await engine.close();
});

it.each([
  ["an empty name", [source("", () => Promise.resolve([]))], []],
  ["a multi-segment name", [source("tickets/api", () => Promise.resolve([]))], []],
  [
    "a duplicate name",
    [source("tickets-api", () => Promise.resolve([])), source("tickets-api", () => Promise.resolve([]))],
    [],
  ],
  ["a static tool in its namespace", [source("tickets-api", () => Promise.resolve([]))], [host("tickets-api/search")]],
])("rejects %s at engine creation", (_, sources, tools) => {
  const drivers = { fake: { versions: [1], open: vi.fn(), close: () => Promise.resolve() } };
  expect(() => createEngine({ tasks: inMemoryCatalog([]), drivers, tools, sources })).toThrow(
    expect.objectContaining({ code: codes.invalid }),
  );
});

it("terminates on a cyclic graph that names a source and reports the cycle", async () => {
  const tickets = source("tickets-api", () => Promise.resolve([host("tickets-api/search")]));
  const loop = [task("a", [{ alias: "b", target: "b" }, search]), task("b", [{ alias: "a", target: "a" }])];
  const { engine, open } = setup(loop, [tickets]);
  await expect(engine.invoke("a", {})).rejects.toMatchObject({ code: codes.invalid });
  await engine.close();
  expect(tickets.list).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
});

it.each([
  ["missing", { name: "tickets-api/search", description: "Search", output: schema }],
  [
    "not compiling",
    { name: "tickets-api/search", description: "Search", input: { ...schema, bogus: true }, output: schema },
  ],
])("fails the run as unavailable when a listed contract is %s", async (_, contract) => {
  const listed = [{ contract, schemaTier: "foreign", execute: echo }] as unknown as HostTool[];
  const tickets = source("tickets-api", () => Promise.resolve(listed));
  const { engine, store, open } = setup(nested, [tickets]);
  const error = await failure(engine.invoke("root", {}));
  await engine.close();
  expect(error.code).toBe(codes.unavailable);
  const trace = await store.read(error.runId);
  expect(trace?.events.at(-1)).toMatchObject({ type: "ended", error: codes.unavailable });
  for (const text of [error.message, String(error.cause), JSON.stringify(trace)]) {
    expect(text).not.toContain("bogus");
  }
  expect(open).not.toHaveBeenCalled();
});

it("compiles only the listed tools that the run binds", async () => {
  const broken = { name: "tickets-api/broken", description: "Broken", input: { bogus: true }, output: schema };
  const listed = [host("tickets-api/search"), { contract: broken, schemaTier: "foreign" as const, execute: echo }];
  const tickets = source("tickets-api", () => Promise.resolve(listed));
  const { engine } = setup([task("child", [search])], [tickets], (_, { call }) => call("search", { id: 7 }));
  await expect(engine.invoke("child", {})).resolves.toMatchObject({ output: { echoed: { id: 7 } } });
  await engine.close();
});

it("records a host tool's own driver in the trace, and host for a tool without one", async () => {
  const tickets = source("tickets-api", () => Promise.resolve([host("tickets-api/search", { driver: "mcp" })]));
  const root = task("root", [search, { alias: "write", target: "storage/write" }]);
  const { engine, store } = setup([root], [tickets], async (_, { call }) => {
    await call("search", {});
    return call("write", {});
  });
  const { runId } = await engine.invoke("root", {});
  await engine.close();
  const trace = await store.read(runId);
  expect(trace?.events.filter(event => event.type === "started")).toMatchObject([
    { name: "root", driver: "fake" },
    { name: "tickets-api/search", driver: "mcp" },
    { name: "storage/write", driver: "host" },
  ]);
});

it("asks a run's own sources, read when it starts, in place of the engine's, and only for that run", async () => {
  const engines = source("tickets-api", () => Promise.resolve([host("tickets-api/search")]));
  const own = source("tickets-api", () =>
    Promise.resolve([host("tickets-api/search", { execute: () => Promise.resolve({ own: true }) })]),
  );
  const { engine } = setup([task("child", [search])], [engines], (_, { call }) => call("search", {}));
  const options = { sources: [own] };
  const started = await engine.start("child", {}, options);
  options.sources = [];
  await expect(started.result).resolves.toMatchObject({ output: { own: true } });
  await expect(engine.invoke("child", {})).resolves.toMatchObject({ output: { echoed: {} } });
  expect([own.list.mock.calls.length, engines.list.mock.calls.length]).toEqual([1, 1]);
  await engine.close();
});

it("fails a run whose own sources are invalid as invalid, and opens no task", async () => {
  const twice = source("tickets-api", () => Promise.resolve([]));
  const { engine, open } = setup([task("child", [search])], []);
  const error = await failure(engine.invoke("child", {}, { sources: [twice, twice] }));
  await engine.close();
  expect(error.code).toBe(codes.invalid);
  expect(open).not.toHaveBeenCalled();
});
