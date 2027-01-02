import { expect, it, vi } from "vitest";

import type { JsonObject } from "@quasit/core";

import { interfaceDigest } from "../../../../src/saved/check/interface.js";
import type { Interface, KnownConnection, ToolInterface } from "../../../../src/saved/check/job.js";
import { isClean, isSound } from "../../../../src/saved/check/result.js";
import { check, verdicts } from "../../../support/saved/reports.js";
import { id } from "../../../support/saved/saving.js";
import {
  callOf,
  type GivenTask,
  interfaceOf,
  objectOf,
  taskCall,
  toolCall,
} from "../../../support/saved/selections.js";

// Each check starts a compiler, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const mail = interfaceOf(objectOf({ to: "string", text: "string" }), objectOf({ sent: "boolean" }));
const connection = (
  basis: KnownConnection["basis"],
  tools: readonly ToolInterface[] = [{ tool: "send", ...mail }],
): KnownConnection => ({
  id: id("c1"),
  basis,
  tools,
});
const sends = (pins?: Parameters<typeof toolCall>[2], input = '{ to: "a", text: "b" }'): GivenTask => ({
  source: `import type { Context } from "./types.js";
export default async (_: object, { tools }: Context) => {
  const { sent } = await tools.callee(${input});
  return { done: !sent };
};
`,
  output: objectOf({ done: "boolean" }),
  tools: [toolCall("c1", "send", pins)],
});

it("a listed tool is bound to the interface that its server has now", async () => {
  const report = await check({ tasks: { a: sends() }, connections: [connection("listed")] });
  expect(verdicts(report)).toEqual({ a: "valid" });
  expect(isClean(report)).toBe(true);
});

it.each<[string, Parameters<typeof toolCall>[2], string | undefined]>([
  ["a fixed argument of another type", { with: { to: 1 } }, "invalid_pins"],
  ["another expected interface", { expected: { input: mail.input, output: { type: "object" } } }, "incompatible"],
  ["a fixed argument that is sent again", { with: { to: "a" } }, "TS2322"],
])("%s is a finding of the binding", async (_name, pins, code) => {
  const report = await check({ tasks: { a: sends(pins) }, connections: [connection("listed")] });
  expect(verdicts(report)).toEqual({ a: `invalid ${String(code)}` });
  expect(isSound(report)).toBe(false);
});

it("fixed arguments leave the caller the rest", async () => {
  const tasks = { a: sends({ with: { to: "a" }, expected: mail }, '{ text: "b" }') };
  expect(verdicts(await check({ tasks, connections: [connection("listed")] }))).toEqual({ a: "valid" });
});

it("a tool that nobody can ask for is outstanding only against a pinned or a seen interface", async () => {
  const contract = interfaceDigest(mail);
  const edge = { alias: "callee", connection: id("c1"), tool: "send", contract };
  const offline = connection(null, []);
  const pinned = await check({ tasks: { a: sends({ expected: mail }) }, connections: [offline] });
  expect(pinned.tasks).toMatchObject([{ isLocalComplete: true, unresolved: [{ ...edge, basis: "pinned" }] }]);
  const seen = await check({ tasks: { a: sends() }, connections: [connection("same destination")] });
  expect(seen.tasks).toMatchObject([{ isLocalComplete: true, unresolved: [{ ...edge, basis: "same destination" }] }]);
  for (const report of [pinned, seen]) {
    expect(verdicts(report)).toEqual({ a: "incomplete" });
    expect([isSound(report), isClean(report)]).toEqual([true, false]);
  }

  // Nothing stands in for an interface that nobody knows, and nobody is blamed for it.
  const unknown = await check({ tasks: { a: sends(undefined, "{ anything: 1 }") }, connections: [offline] });
  expect(unknown.tasks).toMatchObject([{ isLocalComplete: false, unresolved: [], findings: [] }]);
  expect(isSound(unknown)).toBe(false);
});

it("an assumed interface is held to as strictly as a listed one", async () => {
  const offline = [connection(null, [])];
  const seen = [connection("same destination")];
  const wrong = sends({ expected: mail }, '{ to: "a", text: 1 }');
  expect(verdicts(await check({ tasks: { a: wrong }, connections: offline }))).toEqual({ a: "invalid TS2322" });
  const pins = sends({ expected: mail, with: { to: 1 } });
  expect(verdicts(await check({ tasks: { a: pins }, connections: offline }))).toEqual({ a: "invalid invalid_pins" });
  const other = sends({ expected: { ...mail, output: objectOf({ sent: "string" }) } });
  expect(verdicts(await check({ tasks: { a: other }, connections: seen }))).toEqual({ a: "invalid incompatible" });
});

/** The interface of a tool whose argument `to` has this keyword. */
const marked = (keyword: JsonObject) => {
  const { properties, ...input } = mail.input as { properties: JsonObject };
  return { ...mail, input: { ...input, properties: { ...properties, to: { type: "string", ...keyword } } } };
};

it("a keyword of a vendor is a part of the interface and nothing against it", async () => {
  const listed = connection("listed", [{ tool: "send", ...marked({ "x-mcp-header": "to" }), schemaTier: "foreign" }]);
  const as = (expected: Interface) => check({ tasks: { a: sends({ expected }) }, connections: [listed] });
  expect(verdicts(await as(marked({ "x-mcp-header": "to" })))).toEqual({ a: "valid" });
  expect(verdicts(await as(mail))).toEqual({ a: "invalid incompatible" });
});

it("a refused schema is told with its keyword and its place, whether a server listed it or the binding expects it", async () => {
  const { description, ...expected } = marked({ nullable: true });
  const tool = { tool: "send", description, ...expected, schemaTier: "foreign" as const };
  const message = "The schemas of this tool cannot be used. Unsupported keyword at /input/properties/to/nullable";
  const finding = { code: "unsupported_interface", message, field: "tools", alias: "callee" };
  const listed = await check({ tasks: { a: sends() }, connections: [connection("listed", [tool])] });
  expect(listed.tasks[0]?.findings).toEqual([finding]);
  const assumed = await check({ tasks: { a: sends({ expected }) }, connections: [connection(null, [])] });
  expect(assumed.tasks[0]?.findings).toEqual([finding]);
});

it("a tool that the server does not have, a connection that is gone and a lost link are findings", async () => {
  const tasks = {
    a: { tools: [toolCall("c1", "drop")] },
    b: { tools: [toolCall("gone", "send")] },
    c: { tools: [callOf({ kind: "builtin", id: id("gone") }), taskCall("gone", {}, "other")] },
  };
  expect(verdicts(await check({ tasks, connections: [connection("listed")] }))).toEqual({
    a: "invalid missing_tool",
    b: "invalid broken_link",
    c: "invalid broken_link broken_link",
  });
});

it("a caller of a task that cannot be used is blocked, however far away that is", async () => {
  const tasks = {
    a: { tools: [taskCall("b")] },
    b: { tools: [taskCall("c")] },
    c: { source: "export default () => {" },
    d: {},
  };
  const report = await check({ tasks });
  expect(verdicts(report)).toEqual({ a: "blocked", b: "blocked", c: "invalid TS1005", d: "valid" });
  expect(report.tasks.map(({ blockedBy }) => blockedBy)).toEqual([[id("b")], [id("c")], [], []]);
});

it("each task of a cycle is told", async () => {
  const tasks = { a: { tools: [taskCall("b")] }, b: { tools: [taskCall("a")] }, c: { tools: [taskCall("c")] } };
  expect(verdicts(await check({ tasks }))).toEqual({
    a: "invalid cyclic",
    b: "invalid cyclic",
    c: "invalid cyclic",
  });
});

it("a key-value tool is granted only with a fixed namespace", async () => {
  const known = interfaceOf(objectOf({ namespace: "string", key: "string" }), { type: "object" });
  const builtins = [{ id: id("get"), name: "kv/get", known }];
  const reads = (pins: object) => ({ tools: [callOf({ kind: "builtin", id: id("get") }, pins)] });
  const tasks = { a: reads({}), b: reads({ with: { namespace: "own" } }) };
  expect(verdicts(await check({ tasks, builtins }))).toEqual({ a: "invalid not_granted", b: "valid" });
});

it("an inference task is held to its bindings alone", async () => {
  const tasks = {
    a: { driver: "inference", source: "Send it", tools: [toolCall("c1", "send", { with: { to: 1 } })] },
    b: { driver: "inference", source: "Send it", tools: [toolCall("c1", "send", { with: { to: "a" } })] },
  } as const;
  expect(verdicts(await check({ tasks, connections: [connection("listed")] }))).toEqual({
    a: "invalid invalid_pins",
    b: "valid",
  });
});

it("a task whose tools fix more than a run could use is a finding of its own, and nothing of another task", async () => {
  const long = { with: { text: "x".repeat(900_000) } };
  const tools = Array.from({ length: 20 }, (_, index) => taskCall("b", long, "tool" + String(index)));
  const tasks = { a: { tools }, b: { input: objectOf({ text: "string" }) }, c: {} };
  expect(verdicts(await check({ tasks }))).toEqual({ a: "invalid tools_too_large", b: "valid", c: "valid" });
});
