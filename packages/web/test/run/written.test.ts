import { expect, test } from "vitest";

import type { RunCall, ToolList } from "@quasit/api/internal";

import { ReadRunPage } from "../../src/run/page.js";
import { writtenTexts } from "../../src/run/written.js";
import { callsOf } from "../../src/trace/saved-calls.js";
import { markup, textOf } from "../support/markup.js";
import { calledAs, toldRun } from "../support/told-runs.js";

const request = (path: string, method: string, given: Partial<RunCall> = {}) =>
  calledAs(path, {
    name: "desk/request",
    driver: "http",
    input: { method, path: "/tickets/7" },
    output: { status: 200 },
    ...given,
  });
const calls = (...children: RunCall[]) => ({ calls: [calledAs("0", { status: "failed", children })] });

test("a run that failed says what it had written before the tools are read, and no other run does", () => {
  const tree = calls(
    ...[request("0/0", "GET"), request("0/1", "POST"), request("0/2", "PUT", { output: { status: 409 } })],
    used("0/3", "send"),
  );
  const shown = (run: object) =>
    textOf(
      markup(ReadRunPage, { runId: "r1", told: toldRun(run, { tree }), invocationId: undefined, error: undefined }),
    );
  expect(shown({ status: "failed" })).toMatch(
    /the run wrote with desk\/request POST \/tickets\/7\..*can have written with mail\/send\./,
  );
  expect(shown({ status: "failed", test: true })).not.toContain("the run wrote");
  expect(shown({ status: "succeeded" })).not.toContain("the run wrote");
});

const tool = (name: string, readOnly: boolean) => ({ name, readOnly });
const list = {
  builtins: [{ id: "b1", name: "kv/set", readOnly: false }],
  connections: [{ connectionId: "c1", state: "listed", tools: [tool("find", true), tool("send", false)] }],
} as unknown as ToolList;
const used = (path: string, name: string, given: Partial<RunCall> = {}) =>
  calledAs(path, {
    name: "mail/" + name,
    driver: "mcp",
    input: {},
    target: { kind: "connection", id: "c1", tool: name },
    ...given,
  });

const own = (path: string, given: Partial<RunCall> = {}) =>
  calledAs(path, { name: "kv/set", driver: "host", target: { kind: "builtin", id: "b1" }, input: {}, ...given });

const textsOf = (children: RunCall[], tools: ToolList | undefined) =>
  writtenTexts(callsOf(toldRun({}, { tree: calls(...children) }).tree), tools);

test("only a built-in tool is known to have written, and one of a connection can have unless it claims to read", () => {
  expect(textsOf([used("0/0", "find"), used("0/1", "send"), used("0/2", "send"), own("0/3")], list)).toEqual([
    "Before it failed, the run wrote with kv/set.",
    "The run can have written with mail/send (2 times).",
  ]);
});

test.each<[string, Partial<RunCall>, "wrote" | "can have written" | undefined]>([
  ["the service took", { output: { status: 201 } }, "wrote"],
  ["the service refused", { output: { status: 403 } }, undefined],
  ["was sent elsewhere by the service", { output: { status: 308 } }, "can have written"],
  ["broke at the service", { output: { status: 502 } }, "can have written"],
  ["failed after it was sent", { status: "failed", error: "limit" }, "can have written"],
  ["was refused before it had an input", { status: "failed", input: undefined }, undefined],
])("a writing request that %s", (_, given, verb) => {
  const texts = textsOf([request("0/0", "POST", given)], undefined);
  expect(texts).toEqual(
    verb === undefined ? [] : [expect.stringContaining(verb + " with desk/request") as unknown as string],
  );
});

test("the server's mark of a call that can have changed something goes before what its tool says", () => {
  const failed = { status: "failed", error: "limit" } as const;
  const marked = { ...failed, uncertainEffect: true } as const;
  expect(textsOf([used("0/0", "find", marked), own("0/1", marked)], list)).toEqual([
    "The run can have written with mail/find, kv/set.",
  ]);
  expect(textsOf([own("0/0", failed)], list)).toEqual([]);
});
