import { expect, it, vi } from "vitest";

import { type EdgeDecorator, type HostTool, type JsonObject, type ToolBinding } from "@quasit/core";

import { attempt, hostTool } from "../support/journal.js";
import { type Handler, object, task } from "../support/test-run.js";

const twice: ToolBinding[] = ["one", "two"].map(alias => ({ alias, target: "t/shared" }));

/** Calls each of its tools with nothing. */
const eachTool: Handler = async ({ call, tools }) => {
  const outputs: [string, JsonObject][] = [];
  for (const { name } of tools) {
    outputs.push([name, await call(name, {})]);
  }
  return Object.fromEntries(outputs);
};

/** Answers which binding called, in place of the tool. */
const nameEdge: EdgeDecorator = (caller, { alias }, tool) => ({
  ...tool,
  execute: () => Promise.resolve({ by: `${caller.manifest.name} ${alias}` }),
});

function family() {
  const execute = vi.fn<HostTool["execute"]>(() => Promise.resolve({ by: "the tool" }));
  const world = {
    revisions: [task("root", [...twice, { alias: "child", target: "child" }]), task("child", twice)],
    handlers: { root: eachTool, child: eachTool },
    tools: [hostTool("t/shared", execute)],
  };
  return { world, execute };
}

it("each binding of one tool runs what was made of it for that binding alone", async () => {
  const { world, execute } = family();
  await expect(attempt({ ...world, decorateEdge: nameEdge }).result).resolves.toEqual({
    one: { by: "root one" },
    two: { by: "root two" },
    child: { one: { by: "child one" }, two: { by: "child two" } },
  });
  expect(execute).not.toHaveBeenCalled();
});

it("a tool answers each binding for which it was left as it is", async () => {
  const { world } = family();
  const decorateEdge: EdgeDecorator = (caller, binding, tool) =>
    binding.alias === "one" ? nameEdge(caller, binding, tool) : tool;
  await expect(attempt({ ...world, decorateEdge }).result).resolves.toMatchObject({
    one: { by: "root one" },
    two: { by: "the tool" },
    child: { one: { by: "child one" }, two: { by: "the tool" } },
  });
});

it("nothing but the execution of a tool can be replaced", async () => {
  const input = { type: "object", properties: { n: { type: "number" } }, additionalProperties: false };
  const execute = vi.fn<HostTool["execute"]>(() => Promise.resolve({}));
  const contract = { name: "t/typed", description: "", input, output: object };
  const tools: HostTool[] = [{ contract, driver: "kept", execute }];
  const decorateEdge: EdgeDecorator = (_caller, binding, tool) => {
    Object.assign(tool.contract, { input: object });
    Object.assign(binding, { alias: "changed", with: { n: "no number" } });
    return { ...tool, driver: "changed", readOnly: true, execute };
  };
  const root: Handler = async ({ call, tools: offered }) => {
    await call("typed", { n: 1 });
    return {
      offered: offered.map(tool => tool.input),
      refused: await call("typed", { n: "no number" }).then(
        () => false,
        () => true,
      ),
    };
  };
  const revisions = [task("root", [{ alias: "typed", target: "t/typed" }])];
  const { result, journal } = attempt({ revisions, handlers: { root }, tools, decorateEdge });
  await expect(result).resolves.toEqual({ offered: [input], refused: true });
  expect(execute.mock.calls.map(([args]) => args)).toEqual([{ n: 1 }]);
  const opened = journal.records
    .map(({ body }) => JSON.parse(body) as JsonObject)
    .filter(({ name }) => name === "t/typed");
  expect(opened).toMatchObject([{ driver: "kept" }, { driver: "kept" }]);
  expect(opened.every(open => !("readOnly" in open))).toBe(true);
});

it("a task, and a tool bound without its source, are bound as they are", async () => {
  const revisions = [
    task("root", [
      { alias: "child", target: "child" },
      { alias: "away", target: "away/tool" },
    ]),
    task("child"),
  ];
  const sources = [{ name: "away", list: () => Promise.reject(new Error("away")) }];
  const decorateEdge = vi.fn(nameEdge);
  const test = { answers: { "away/tool": [{ output: { mocked: true } }] } };
  const { result } = attempt({ revisions, handlers: { root: eachTool }, sources, decorateEdge }, [], { test });
  await expect(result).resolves.toEqual({ child: { ran: "child" }, away: { mocked: true } });
  expect(decorateEdge).not.toHaveBeenCalled();
});
