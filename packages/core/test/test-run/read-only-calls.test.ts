import { expect, it } from "vitest";

import type { ToolSource } from "@quasit/core";

import { evaluating } from "../support/evaluating.js";
import { callThrough, counted, task } from "../support/test-run.js";

const readOnly = (name: string) => ({ ...counted(name), readOnly: true as const });

it("records readOnly of a call to a tool that declared it, and of no other call", async () => {
  const aliases = ["get", "put", "child"];
  const bindings = [
    { alias: "get", target: "notes/get" },
    { alias: "put", target: "notes/put" },
    { alias: "child", target: "child" },
  ];
  const { evaluate } = evaluating(
    [task("root", bindings), task("child")],
    {
      root: async ({ call }) => {
        for (const alias of aliases) {
          await call(alias, {});
        }
        return {};
      },
    },
    { tools: [readOnly("notes/get"), counted("notes/put")] },
  );
  const { ended, calls } = await evaluate("root", {});
  expect(ended).toEqual({});
  const bodies = calls.map(({ issue }) => issue.body);
  expect(bodies.map(({ name, readOnly }) => [name, readOnly])).toEqual([
    ["root", undefined],
    ["notes/get", true],
    ["notes/put", undefined],
    ["child", undefined],
  ]);
  expect(bodies.filter(body => Object.hasOwn(body, "readOnly")).map(({ name }) => name)).toEqual(["notes/get"]);
});

/** A root that calls `api/get` through the alias `get`, over a source that lists it as read-only or fails. */
function listing(away: boolean) {
  const conn = readOnly("api/get");
  const list = () => (away ? Promise.reject(new Error("connection refused")) : Promise.resolve([conn]));
  const source: ToolSource = { name: "api", list };
  const root = task("root", [{ alias: "get", target: "api/get" }]);
  return { ...evaluating([root], { root: callThrough }, { sources: [source] }), conn };
}

it.each([
  ["pinned", { "api/get": [{ input: { id: 1 }, output: { got: 1 } }] }],
  ["mocked", { "api/get": [{ output: { got: 1 } }] }],
])("marks a %s test call of a listed read-only tool readOnly, though the tool never ran", async (mode, answers) => {
  const { evaluate, conn } = listing(false);
  const { ended, calls } = await evaluate("root", { alias: "get", args: { id: 1 } }, { answers });
  expect(ended).toEqual({ out: { got: 1 } });
  expect(calls[1]?.issue.body).toMatchObject({ name: "api/get", mode, readOnly: true });
  expect(conn.execute).not.toHaveBeenCalled();
});

it("leaves readOnly off a test call of a tool its source could not list", async () => {
  const answers = { "api/get": [{ input: { id: 1 }, output: { got: 1 } }] };
  const { ended, calls } = await listing(true).evaluate("root", { alias: "get", args: { id: 1 } }, { answers });
  expect(ended).toEqual({ out: { got: 1 } });
  expect(calls[1]?.issue.body).toMatchObject({ name: "api/get", mode: "pinned", unlisted: true });
  expect(calls[1]?.issue.body).not.toHaveProperty("readOnly");
});
