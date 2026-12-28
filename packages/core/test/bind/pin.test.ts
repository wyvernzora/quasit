import { expect, it, vi } from "vitest";

import {
  codes,
  compileSchema,
  createEngine,
  inMemoryCatalog,
  inMemoryRunStore,
  type EngineOptions,
  type HostTool,
  type Invocation,
  type Json,
  type JsonObject,
  type RunEvent,
  type TaskDriver,
  type TaskRevision,
  type ToolBinding,
} from "@quasit/core";

import { pinBinding } from "../../src/bind/pin.js";

const loose = { type: "object" };
const storage = {
  type: "object",
  properties: { namespace: { type: "string" }, key: { type: "string" } },
  required: ["namespace", "key"],
  additionalProperties: false,
};
const narrowed = { ...storage, properties: { key: { type: "string" } }, required: ["key"] };
const note = { alias: "get_note", target: "storage/get", with: { namespace: "notes" } };
const cooldown = { alias: "get_cooldown", target: "storage/get", with: { namespace: "cooldowns" } };
const plain = { alias: "get", target: "storage/get" };

function task(name: string, tools: ToolBinding[], input: JsonObject = loose): TaskRevision {
  return {
    revision: "v1",
    manifest: { name, description: name, driver: "fake", input, output: loose, tools },
    artifact: { version: 1, payload: {} },
  };
}

function host(input: JsonObject = storage, execute: HostTool["execute"] = args => Promise.resolve({ args })) {
  const tool = { contract: { name: "storage/get", description: "Read a value", input, output: loose }, execute };
  return { ...tool, execute: vi.fn(tool.execute) };
}

type Handler = (invocation: Invocation, name: string, input: JsonObject) => Promise<JsonObject>;

function driver(run: Handler) {
  const open = vi.fn<TaskDriver["open"]>((_artifact, contract, invocation) =>
    Promise.resolve({ run: input => run(invocation, contract.name, input), dispose: () => Promise.resolve() }),
  );
  return { open, versions: [1], close: () => Promise.resolve() };
}

async function invoke(revisions: TaskRevision[], run: Handler, options: Partial<EngineOptions> = {}) {
  const fake = driver(run);
  const engine = createEngine({ tasks: inMemoryCatalog(revisions), drivers: { fake }, policy: () => true, ...options });
  try {
    return await engine.invoke("root", {});
  } finally {
    await engine.close();
  }
}

it("merges each alias's own pins into its calls and leaves an unpinned alias of the same tool alone", async () => {
  const storageTool = host();
  const { output } = await invoke(
    [task("root", [note, cooldown, plain])],
    async ({ call }) => ({
      note: await call("get_note", { key: "a" }),
      cooldown: await call("get_cooldown", { key: "b" }),
      plain: await call("get", { namespace: "own", key: "c" }),
    }),
    { tools: [storageTool] },
  );
  expect(storageTool.execute.mock.calls.map(([args]) => args)).toEqual([
    { key: "a", namespace: "notes" },
    { key: "b", namespace: "cooldowns" },
    { namespace: "own", key: "c" },
  ]);
  expect(output).toEqual({
    note: { args: { key: "a", namespace: "notes" } },
    cooldown: { args: { key: "b", namespace: "cooldowns" } },
    plain: { args: { namespace: "own", key: "c" } },
  });
});

it("describes a pinned alias without its pinned properties and an unpinned alias with the target's schema", async () => {
  let tools: Invocation["tools"] = [];
  await invoke(
    [task("root", [note, plain])],
    invocation => {
      tools = invocation.tools;
      return Promise.resolve({});
    },
    { tools: [host()] },
  );
  expect(tools).toEqual([
    { name: "get_note", description: "Read a value", input: narrowed, output: loose },
    { name: "get", description: "Read a value", input: storage, output: loose },
  ]);
});

type Started = Extract<RunEvent, { type: "started" }>;

async function calls(store: ReturnType<typeof inMemoryRunStore>, runId: string, name: string) {
  const events = (await store.read(runId))?.events ?? [];
  const started = events.filter((event): event is Started => event.type === "started" && event.name === name);
  const ids = started.map(({ invocationId }) => invocationId);
  const finished = events.filter(event => event.type === "finished" && ids.includes(event.invocationId));
  return { started, finished };
}

it("refuses a call that sends a pinned key like an input the target's schema rejects", async () => {
  const store = inMemoryRunStore();
  const storageTool = host();
  const errors: unknown[] = [];
  const run = (maxBytes: number) =>
    invoke(
      [task("root", [note])],
      async ({ call }) => {
        errors.length = 0;
        for (const args of [{ key: "a", namespace: "own" }, { key: 1 }]) {
          errors.push(await call("get_note", args).catch((error: unknown) => error));
        }
        return {};
      },
      { tools: [storageTool], limits: { maxBytes }, history: { store, canRead: () => true, capture: () => true } },
    );
  // The root's input and output take 2 bytes each, the arguments as sent 29 and the merged input 29.
  await expect(run(61)).rejects.toMatchObject({ code: codes.limit });
  const result = run(62);
  await expect(result).resolves.toBeDefined();
  const { runId } = await result;
  expect(storageTool.execute).not.toHaveBeenCalled();
  expect(errors).toEqual(Array(2).fill(expect.objectContaining({ code: codes.invalid })));
  expect(errors[0]).toEqual(errors[1]);
  const { started, finished } = await calls(store, runId, "storage/get");
  // The refused call is traced with the arguments as sent; the schema-rejected one with its merged input.
  expect(started.map(({ input }) => input)).toEqual([
    { value: { key: "a", namespace: "own" } },
    { value: { key: 1, namespace: "notes" } },
  ]);
  expect(finished).toEqual(Array(2).fill(expect.objectContaining({ status: "failed", error: codes.invalid })));
});

const modern = "https://json-schema.org/draft/2020-12/schema";
const foreign = (input: JsonObject) => ({ ...host(input), schemaTier: "foreign" as const });
const referenced = {
  ...storage,
  $defs: { namespace: { enum: ["notes"] } },
  properties: { namespace: { $ref: "#/$defs/namespace" }, key: { type: "string" } },
};
const dangling = { ...referenced, properties: { ...referenced.properties, key: { $ref: "#/properties/namespace" } } };
const refusals: [string, HostTool, Json][] = [
  ["no properties", host(loose), { namespace: "notes" }],
  // The strict tier also refuses a required key it does not declare, so these use a schema without that rule.
  ["an undeclared key", foreign({ type: "object", properties: storage.properties }), { other: "notes" }],
  ["an inherited key", foreign({ type: "object", properties: storage.properties }), { constructor: "notes" }],
  ["something other than a mapping", host(), null],
  ["a value of the wrong type", host(), { namespace: 1 }],
  ["minProperties", host({ ...storage, minProperties: 1 }), { namespace: "notes" }],
  ["maxProperties", host({ ...storage, maxProperties: 2 }), { namespace: "notes" }],
  ["oneOf", foreign({ ...storage, oneOf: [{}] }), { namespace: "notes" }],
  ["anyOf", foreign({ ...storage, anyOf: [{}] }), { namespace: "notes" }],
  ["allOf", foreign({ ...storage, allOf: [{}] }), { namespace: "notes" }],
  ["not", foreign({ ...storage, not: { required: ["other"] } }), { namespace: "notes" }],
  // The dialect ignores `then` and `else` without `if`, which the compiler refuses.
  ["if and then", foreign({ ...storage, if: { required: ["key"] }, then: {} }), { namespace: "notes" }],
  ["if and else", foreign({ ...storage, if: { required: ["key"] }, else: {} }), { namespace: "notes" }],
  ["dependencies", foreign({ ...storage, dependencies: { key: ["namespace"] } }), { namespace: "notes" }],
  [
    "dependentRequired",
    foreign({ ...storage, $schema: modern, dependentRequired: { key: ["namespace"] } }),
    { namespace: "notes" },
  ],
  ["dependentSchemas", foreign({ ...storage, $schema: modern, dependentSchemas: { key: {} } }), { namespace: "notes" }],
  ["patternProperties", foreign({ ...storage, patternProperties: { "^n": { type: "string" } } }), { namespace: "n" }],
  ["propertyNames", foreign({ ...storage, propertyNames: { maxLength: 16 } }), { namespace: "notes" }],
  [
    "$ref",
    foreign({ ...storage, $defs: { root: { required: ["namespace"] } }, $ref: "#/$defs/root" }),
    { namespace: "notes" },
  ],
  ["const", foreign({ ...storage, const: { namespace: "notes" } }), { namespace: "notes" }],
  ["enum", foreign({ ...storage, enum: [{ namespace: "notes" }] }), { namespace: "notes" }],
  ["a value its referenced definition rejects", foreign(referenced), { namespace: "other" }],
  ["a narrowing that leaves a reference dangling", foreign(dangling), { namespace: "notes" }],
];

// Each schema accepts the pinned values alone, so only the rule named refuses the pin.
it.each(refusals)("refuses a binding before anything runs when it pins %s", async (_, tool, pins) => {
  const binding = { ...note, with: pins } as ToolBinding;
  const run = vi.fn<Handler>(() => Promise.resolve({}));
  // The same tool binds without the pin, so the refusal is the pin's.
  await expect(invoke([task("root", [plain])], run, { tools: [tool] })).resolves.toBeDefined();
  run.mockClear();
  await expect(invoke([task("root", [binding])], run, { tools: [tool] })).rejects.toMatchObject({
    code: codes.invalid,
  });
  expect(run).not.toHaveBeenCalled();
});

it("checks a pin through the target's references and ignores the properties left to the caller", async () => {
  const tool = foreign(referenced);
  const { output } = await invoke([task("root", [note])], ({ call }) => call("get_note", { key: "a" }), {
    tools: [tool],
  });
  expect(output).toEqual({ args: { key: "a", namespace: "notes" } });
});

it("accepts a pin whose property name nearly fills the schema size limit", async () => {
  const key = "a".repeat(16400);
  const tool = host({ type: "object", properties: { [key]: { type: "string" } } });
  const binding = { ...note, with: { [key]: "ok" } };
  const run = invoke([task("root", [binding])], ({ call }) => call("get_note", {}), { tools: [tool] });
  await expect(run).resolves.toMatchObject({ output: { args: { [key]: "ok" } } });
  expect(tool.execute.mock.calls.map(([args]) => args)).toEqual([{ [key]: "ok" }]);
});

it("delivers a pinned property named like an inherited one when the call leaves it out", async () => {
  const tool = host({ type: "object", properties: { constructor: { type: "string" }, key: { type: "string" } } });
  const binding = { ...note, with: { constructor: "notes" } };
  const run = invoke([task("root", [binding])], ({ call }) => call("get_note", { key: "a" }), { tools: [tool] });
  await expect(run).resolves.toMatchObject({ output: { args: { key: "a", constructor: "notes" } } });
});

it("hides and fixes a pinned property that declares a default", async () => {
  const defaulted = { ...storage, properties: { ...storage.properties, namespace: { type: "string", default: "x" } } };
  const tool = foreign(defaulted);
  let described: JsonObject | undefined;
  const errors: unknown[] = [];
  await invoke(
    [task("root", [note])],
    async ({ call, tools }) => {
      described = tools[0]?.input;
      errors.push(await call("get_note", { key: "a", namespace: "x" }).catch((error: unknown) => error));
      return call("get_note", { key: "b" });
    },
    { tools: [tool] },
  );
  expect(described).toEqual({ ...defaulted, properties: { key: { type: "string" } }, required: ["key"] });
  expect(errors).toEqual([expect.objectContaining({ code: codes.invalid })]);
  expect(tool.execute.mock.calls.map(([args]) => args)).toEqual([{ key: "b", namespace: "notes" }]);
});

it("names only the alias when it refuses a pin, never the schema or the value", () => {
  const properties = { ...storage.properties, namespace: { enum: ["secret value"] } };
  const schema = { ...storage, description: "server text", properties };
  const bound = { tool: host(schema), input: compileSchema(schema), output: compileSchema(loose) };
  const binding = { ...note, with: { namespace: "other value" } };
  expect(() => pinBinding(bound, binding, schema)).toThrow(/^Invalid pinned input: get_note$/);
});

it("merges pins into the input of a child task", async () => {
  const child = task("storage/get", [], storage);
  const { output } = await invoke([task("root", [note]), child], ({ call }, name, input) =>
    name === "root" ? call("get_note", { key: "a" }) : Promise.resolve({ received: input }),
  );
  expect(output).toEqual({ received: { key: "a", namespace: "notes" } });
});

it("gives each alias of one child task its own pins", async () => {
  const child = task("storage/get", [], storage);
  const received: JsonObject[] = [];
  await invoke([task("root", [note, cooldown, plain]), child], async ({ call }, name, input) => {
    if (name !== "root") {
      received.push(input);
    } else {
      const calls: [string, JsonObject][] = [
        ["get_note", { key: "a" }],
        ["get_cooldown", { key: "b" }],
        ["get", { namespace: "own", key: "c" }],
      ];
      for (const [alias, args] of calls) {
        await call(alias, args).catch(() => undefined);
      }
    }
    return {};
  });
  expect(received).toEqual([
    { key: "a", namespace: "notes" },
    { key: "b", namespace: "cooldowns" },
    { namespace: "own", key: "c" },
  ]);
});

it("refuses a call to a child task that sends a pinned key, and the child never runs", async () => {
  const child = task("storage/get", [], storage);
  const ran: string[] = [];
  const errors: unknown[] = [];
  await invoke([task("root", [note]), child], async ({ call }, name) => {
    ran.push(name);
    if (name === "root") {
      errors.push(await call("get_note", { key: "a", namespace: "other" }).catch((error: unknown) => error));
    }
    return {};
  });
  expect(errors).toEqual([expect.objectContaining({ code: codes.invalid })]);
  expect(ran).toEqual(["root"]);
});

it("merges pins into a call to a foreign tool that a source lists", async () => {
  const listed = { ...foreign(referenced), contract: { ...host().contract, name: "notes-api/get", input: referenced } };
  const source = { name: "notes-api", list: () => Promise.resolve([listed]) };
  let described: JsonObject | undefined;
  const { output } = await invoke(
    [task("root", [{ ...note, target: "notes-api/get" }])],
    ({ call, tools }) => {
      described = tools[0]?.input;
      return call("get_note", { key: "a" });
    },
    { sources: [source] },
  );
  expect(described).toEqual({ ...referenced, properties: { key: { type: "string" } }, required: ["key"] });
  expect(output).toEqual({ args: { key: "a", namespace: "notes" } });
});

it("traces and charges the merged input", async () => {
  const store = inMemoryRunStore();
  const tool = host(storage, () => Promise.resolve({}));
  const root = task("root", [note]);
  const run: Handler = ({ call }) => call("get_note", { key: "a" });
  // The root's input and output and the tool's output take 2 bytes each, the merged input 31.
  await expect(invoke([root], run, { tools: [tool], limits: { maxBytes: 36 } })).rejects.toMatchObject({
    code: codes.limit,
  });
  const history = { store, canRead: () => true, capture: () => true };
  const { runId } = await invoke([root], run, { tools: [tool], limits: { maxBytes: 37 }, history });
  const { started } = await calls(store, runId, "storage/get");
  expect(started.map(({ input }) => input)).toEqual([{ value: { key: "a", namespace: "notes" } }]);
});

it("compares expected schemas with the target's full contract", async () => {
  const run: Handler = ({ call }) => call("get_note", { key: "a" });
  const full = { ...note, expected: { input: storage, output: loose } };
  await expect(invoke([task("root", [full])], run, { tools: [host()] })).resolves.toBeDefined();
  const partial = { ...note, expected: { input: narrowed, output: loose } };
  await expect(invoke([task("root", [partial])], run, { tools: [host()] })).rejects.toMatchObject({
    code: codes.invalid,
  });
});

const unpinning: [string, NonNullable<EngineOptions["policy"]>][] = [
  ["the binding", (_, binding) => Reflect.deleteProperty(binding.with ?? {}, "namespace")],
  ["the caller's manifest", caller => Reflect.deleteProperty(caller.manifest.tools?.[0]?.with ?? {}, "namespace")],
];

it.each(unpinning)("keeps the pins when the policy deletes one through %s", async (_, policy) => {
  const storageTool = host();
  // Unlike the in-memory catalog, this one hands the engine objects it does not freeze.
  const tasks = {
    snapshot: () => Promise.resolve({ tasks: new Map([["root", task("root", [structuredClone(note)])]]) }),
  };
  const results: unknown[] = [];
  await invoke(
    [],
    async ({ call }) => {
      for (const args of [{ key: "a", namespace: "own" }, { key: "b" }]) {
        results.push(await call("get_note", args).catch((error: unknown) => error));
      }
      return {};
    },
    { tasks, tools: [storageTool], policy },
  );
  expect(results).toEqual([
    expect.objectContaining({ code: codes.invalid }),
    { args: { key: "b", namespace: "notes" } },
  ]);
  expect(storageTool.execute.mock.calls.map(([args]) => args)).toEqual([{ key: "b", namespace: "notes" }]);
});

it("keeps pins and the described schema out of reach of a driver, a tool and later calls", async () => {
  const scoped = { ...storage, properties: { ...storage.properties, namespace: loose } };
  const received: JsonObject[] = [];
  const tool = host(scoped, args => {
    received.push(structuredClone(args));
    const { namespace } = args;
    if (namespace && typeof namespace === "object" && !Array.isArray(namespace)) {
      namespace.name = "changed";
    }
    return Promise.resolve({});
  });
  const binding = { ...note, with: { namespace: { name: "notes" } } };
  const described: JsonObject[] = [];
  const fake = driver(async ({ call, tools }) => {
    const input = tools[0]?.input ?? {};
    described.push(structuredClone(input));
    // Reach into a nested schema, which the described schema could otherwise share with the target's.
    const properties = input.properties as Record<string, JsonObject> | undefined;
    if (properties?.key) {
      properties.key.type = "number";
    }
    const args = { key: "a" };
    await call("get_note", args);
    Object.assign(args, { namespace: "own" });
    return call("get_note", { key: "b" });
  });
  const tasks = inMemoryCatalog([task("root", [binding])]);
  const engine = createEngine({ tasks, drivers: { fake }, tools: [tool], policy: () => true });
  await engine.invoke("root", {});
  await engine.invoke("root", {});
  await engine.close();
  expect(received).toEqual(["a", "b", "a", "b"].map(key => ({ key, namespace: { name: "notes" } })));
  expect(described).toEqual(Array(2).fill({ ...scoped, properties: { key: { type: "string" } }, required: ["key"] }));
  expect(binding.with).toEqual({ namespace: { name: "notes" } });
});
