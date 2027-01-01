import { expect, it, vi } from "vitest";

import {
  codes,
  compileSchema,
  type EvaluationHost,
  type HostTool,
  inMemoryCatalog,
  type Invocation,
  type Json,
  type JsonObject,
  type TaskRevision,
  type ToolBinding,
} from "@quasit/core";

import { pinBinding } from "../../src/bind/pin.js";
import { attempt, ending, type World } from "../support/journal.js";
import { callsOf } from "../support/recording/observations.js";
import { task } from "../support/test-run.js";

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

function host(input: JsonObject = storage, execute: HostTool["execute"] = args => Promise.resolve({ args })) {
  const tool = { contract: { name: "storage/get", description: "Read a value", input, output: loose }, execute };
  return { ...tool, execute: vi.fn(tool.execute) };
}

type Handler = (invocation: Invocation, name: string, input: JsonObject) => Promise<JsonObject>;

/** Evaluate `root` to its end and give what it answered and recorded. Each task is run by `run`, which gets its name. */
async function invoke(revisions: TaskRevision[], run: Handler, options: Partial<EvaluationHost> = {}) {
  const byName = (name: string) => [name, (invocation: Invocation, input: JsonObject) => run(invocation, name, input)];
  const handlers = Object.fromEntries(["root", "storage/get"].map(byName)) as World["handlers"];
  const { result, settled, journal } = attempt({ revisions, handlers, ...options });
  await ending(result);
  await settled;
  return { output: await result, records: journal.records };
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

it("refuses a call that sends a pinned key like an input the target's schema rejects", async () => {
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
      { tools: [storageTool], limits: { maxBytes } },
    );
  // The root's input and output take 2 bytes each, the arguments as sent 29 and the merged input 29.
  await expect(run(61)).rejects.toMatchObject({ code: codes.limit });
  const { records } = await run(62);
  expect(storageTool.execute).not.toHaveBeenCalled();
  expect(errors).toEqual(Array(2).fill(expect.objectContaining({ code: codes.invalid })));
  expect(errors[0]).toEqual(errors[1]);
  const refused = callsOf(records, "storage/get");
  // The refused call is recorded with the arguments as sent; the schema-rejected one with its merged input.
  const inputs = [
    { key: "a", namespace: "own" },
    { key: 1, namespace: "notes" },
  ];
  expect(refused.map(({ issue }) => issue.body.input)).toEqual(inputs);
  const subjects = refused.map(({ issue: { step } }) => step.subject);
  const subject = { alias: "get_note", target: "storage/get", leaf: true };
  expect(subjects).toEqual([
    { ...subject, input: inputs[0], pinConflict: true },
    { ...subject, input: inputs[1] },
  ]);
  const failed = { status: "failed", error: codes.invalid, message: "Invalid arguments for get_note" };
  expect(refused.map(({ answer }) => answer?.body)).toMatchObject([failed, failed]);
});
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
  ["oneOf", foreign({ ...storage, oneOf: [{}] }), { namespace: "notes" }],
  [
    "$ref",
    foreign({ ...storage, $defs: { root: { required: ["namespace"] } }, $ref: "#/$defs/root" }),
    { namespace: "notes" },
  ],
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

it("delivers a pinned property named like an inherited one when the call leaves it out", async () => {
  const tool = host({ type: "object", properties: { constructor: { type: "string" }, key: { type: "string" } } });
  const binding = { ...note, with: { constructor: "notes" } };
  const run = invoke([task("root", [binding])], ({ call }) => call("get_note", { key: "a" }), { tools: [tool] });
  await expect(run).resolves.toMatchObject({ output: { args: { key: "a", constructor: "notes" } } });
});

it("names only the alias when it refuses a pin, never the schema or the value", () => {
  const properties = { ...storage.properties, namespace: { enum: ["secret value"] } };
  const schema = { ...storage, description: "server text", properties };
  const bound = { tool: host(schema), input: compileSchema(schema), output: compileSchema(loose) };
  const binding = { ...note, with: { namespace: "other value" } };
  expect(() => pinBinding(bound, binding, schema)).toThrow(/^Invalid pinned input: get_note$/);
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
  const { records } = await invoke([task("root", [note]), child], async ({ call }, name) => {
    ran.push(name);
    if (name === "root") {
      errors.push(await call("get_note", { key: "a", namespace: "other" }).catch((error: unknown) => error));
    }
    return {};
  });
  expect(errors).toEqual([expect.objectContaining({ code: codes.invalid })]);
  expect(ran).toEqual(["root"]);
  expect(callsOf(records, "storage/get")).toMatchObject([
    { issue: { step: { subject: { input: { key: "a", namespace: "other" }, pinConflict: true } } } },
  ]);
});

it("records and charges the merged input", async () => {
  const tool = host(storage, () => Promise.resolve({}));
  const root = task("root", [note]);
  const run: Handler = ({ call }) => call("get_note", { key: "a" });
  // The root's input and output and the tool's output take 2 bytes each, the merged input 31.
  await expect(invoke([root], run, { tools: [tool], limits: { maxBytes: 36 } })).rejects.toMatchObject({
    code: codes.limit,
  });
  const { records } = await invoke([root], run, { tools: [tool], limits: { maxBytes: 37 } });
  const input = { key: "a", namespace: "notes" };
  const recorded = callsOf(records, "storage/get");
  expect(recorded.map(({ issue }) => [issue.step.subject.input, issue.body.input])).toEqual([[input, input]]);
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

const unpinning: [string, NonNullable<EvaluationHost["policy"]>][] = [
  ["the binding", (_, binding) => Reflect.deleteProperty(binding.with ?? {}, "namespace")],
  ["the caller's manifest", caller => Reflect.deleteProperty(caller.manifest.tools?.[0]?.with ?? {}, "namespace")],
];

it.each(unpinning)("keeps the pins when the policy deletes one through %s", async (_, policy) => {
  const storageTool = host();
  // Unlike the in-memory catalog, this one hands out objects that it does not freeze.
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
  const run: Handler = async ({ call, tools }) => {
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
  };
  const tasks = inMemoryCatalog([task("root", [binding])]);
  await invoke([], run, { tasks, tools: [tool] });
  await invoke([], run, { tasks, tools: [tool] });
  expect(received).toEqual(["a", "b", "a", "b"].map(key => ({ key, namespace: { name: "notes" } })));
  expect(described).toEqual(Array(2).fill({ ...scoped, properties: { key: { type: "string" } }, required: ["key"] }));
  expect(binding.with).toEqual({ namespace: { name: "notes" } });
});
