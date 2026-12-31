import { expect, test, vi } from "vitest";

import {
  checkBindings,
  codes,
  createEngine,
  type HostTool,
  inMemoryCatalog,
  type JsonObject,
  RunError,
  type TaskRevision,
  type ToolBinding,
  type ToolSource,
} from "@quasit/core";

const loose = { type: "object" };
const keyed = {
  type: "object",
  properties: { namespace: { type: "string" }, key: { type: "string" } },
  required: ["namespace", "key"],
  additionalProperties: false,
};

function task(name: string, tools: ToolBinding[], input: JsonObject = loose): TaskRevision {
  return {
    revision: "rev-" + name,
    manifest: { name, description: "Task " + name, driver: "fake", input, output: loose, tools },
    artifact: { version: 1, payload: {} },
  };
}

const execute = vi.fn(() => Promise.resolve({}));
const tool = (name: string, input: JsonObject = keyed, extra: Partial<HostTool> = {}): HostTool => ({
  contract: { name, description: "Tool " + name, input, output: loose },
  execute,
  ...extra,
});
const fake = { versions: [1], open: vi.fn(), close: () => Promise.resolve() };
const drivers = { fake };
const tools = [tool("kv/get"), tool("both"), tool("refused")];
const policy = (_: TaskRevision, binding: ToolBinding) => binding.target !== "refused";
const listed = [tool("remote/bad", { type: "object", properties: { x: { type: "nope" } } }, { schemaTier: "foreign" })];

/** The code a run of `root` fails with, on an engine that knows the same tasks, tools, sources and policy. */
async function runCode(revisions: TaskRevision[], root: string) {
  const sources: ToolSource[] = [
    { name: "remote", list: () => Promise.resolve(listed) },
    { name: "down", list: () => Promise.reject(new Error("down")) },
  ];
  const engine = createEngine({ tasks: inMemoryCatalog(revisions), drivers, tools, sources, policy });
  try {
    await engine.invoke(root, {});
    return "succeeded";
  } catch (error) {
    return error instanceof RunError ? error.code : "thrown";
  } finally {
    await engine.close();
  }
}

const cases: [string, ToolBinding, string, boolean][] = [
  ["a missing target", { alias: "a", target: "nowhere" }, codes.unavailable, false],
  ["an ambiguous target", { alias: "a", target: "both" }, codes.unavailable, false],
  ["a target the policy refuses", { alias: "a", target: "refused" }, codes.tool, false],
  ["a mismatched revision", { alias: "a", target: "leaf", revision: "other" }, codes.invalid, false],
  [
    "a mismatched expected contract",
    { alias: "a", target: "kv/get", expected: { input: loose, output: loose } },
    codes.invalid,
    false,
  ],
  ["a pin of the wrong type", { alias: "a", target: "kv/get", with: { namespace: 1 } }, codes.invalid, true],
  ["a pin of a property the target lacks", { alias: "a", target: "kv/get", with: { other: "x" } }, codes.invalid, true],
  ["a listed tool whose contract does not compile", { alias: "a", target: "remote/bad" }, codes.unavailable, false],
  ["an invalid alias", { alias: "not valid", target: "leaf" }, codes.invalid, false],
  ["a cycle back to the caller", { alias: "a", target: "loop" }, codes.invalid, false],
];

test.each(cases)("%s fails the check with the code a run of the task fails with", async (_, binding, code, pin) => {
  const revisions = [
    task("root", [binding]),
    task("leaf", []),
    task("both", []),
    task("loop", [{ alias: "back", target: "root" }]),
  ];
  const checks = checkBindings({
    tasks: new Map(revisions.map(r => [r.manifest.name, r])),
    drivers,
    tools,
    policy,
    listed: new Map([["remote", listed]]),
  });
  expect(checks.get("root")).toEqual([{ status: "failed", code, message: expect.any(String) as string, pin }]);
  expect(await runCode(revisions, "root")).toBe(code);
  expect(execute).not.toHaveBeenCalled();
  expect(fake.open).not.toHaveBeenCalled();
});

test("every failing binding is reported, a good one is typed for its caller and an unreachable source is unverified", () => {
  const revisions = [
    task("root", [
      { alias: "first", target: "nowhere" },
      { alias: "note", target: "kv/get", with: { namespace: "notes" } },
      { alias: "second", target: "kv/get", with: { namespace: 2 } },
      { alias: "far", target: "down/anything" },
      { alias: "leaf", target: "leaf" },
    ]),
    task("leaf", [{ alias: "missing", target: "gone" }]),
  ];
  const tasks = new Map(revisions.map(r => [r.manifest.name, r]));
  const checks = checkBindings({ tasks, drivers, tools, policy, listed: new Map([["down", undefined]]) });
  expect(checks.get("root")?.map(check => check.status)).toEqual(["failed", "bound", "failed", "unverified", "bound"]);
  expect(checks.get("root")?.[1]).toEqual({
    status: "bound",
    contract: {
      name: "kv/get",
      description: "Tool kv/get",
      input: { ...keyed, properties: { key: { type: "string" } }, required: ["key"] },
      output: loose,
    },
  });
  expect(checks.get("leaf")).toMatchObject([{ status: "failed", code: codes.unavailable }]);
});

test("a target is bound once for all its bindings, which it fails alike", () => {
  const read = vi.fn(() => [1]);
  const counted = {
    ...fake,
    get versions() {
      return read();
    },
  };
  const bad = task("bad", [], { type: "object", properties: { x: { type: "nope" } } });
  const callers = ["a", "b"].map(name =>
    task(name, [
      { alias: "fine", target: "fine" },
      { alias: "bad", target: "bad" },
    ]),
  );
  const revisions = [...callers, task("fine", []), bad];
  const checks = checkBindings({
    tasks: new Map(revisions.map(one => [one.manifest.name, one])),
    drivers: { fake: counted },
    policy: () => true,
  });
  expect(checks.get("a")).toMatchObject([{ status: "bound" }, { status: "failed", code: codes.invalid }]);
  expect(checks.get("b")).toEqual(checks.get("a"));
  expect(read).toHaveBeenCalledTimes(2);
});
