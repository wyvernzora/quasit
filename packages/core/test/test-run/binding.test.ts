import { expect, it } from "vitest";

import { codes, type ToolSource } from "@quasit/core";

import { evaluating } from "../support/evaluating.js";
import { callThrough, counted, task } from "../support/test-run.js";

/** A root bound to two tools of a source that cannot list, and a root bound to only the first. */
function away() {
  const list = () => Promise.reject(new Error("connection refused"));
  const source: ToolSource = { name: "api", list };
  const get = { alias: "get", target: "api/get" };
  const both = [get, { alias: "put", target: "api/put" }];
  const handlers = { root: callThrough, one: callThrough };
  return evaluating([task("root", both), task("one", [get])], handlers, { sources: [source] });
}

it("binds a source's needed tools that all have answers when it cannot list, and marks them", async () => {
  const answers = { "api/get": [{ input: { id: 1 }, output: { got: 1 } }], "api/put": [{ output: {} }] };
  const { ended, calls } = await away().evaluate("root", { alias: "get", args: { id: 1 } }, { answers });
  expect(ended).toEqual({ out: { got: 1 } });
  expect(calls[1]?.issue.body).toMatchObject({ name: "api/get", mode: "pinned", unlisted: true });
});

it("binds an unanswered tool of a source that cannot list, and refuses it only when it is called", async () => {
  const { evaluate } = away();
  const answers = { "api/get": [{ output: { got: 1 } }] };
  // `api/put` has no answer, and the run never calls it.
  const answered = await evaluate("root", { alias: "get", args: {} }, { answers });
  expect(answered.ended).toEqual({ out: { got: 1 } });
  expect(answered.calls.map(({ issue }) => issue.body.name)).toEqual(["root", "api/get"]);
  const refused = await evaluate("root", { alias: "put", args: {} }, { answers });
  expect(refused.ended).toMatchObject({ code: codes.tool });
  expect(refused.calls[1]?.issue.body).toMatchObject({ name: "api/put", mode: "refused", unlisted: true });
  const normal = await evaluate("one", { alias: "get", args: {} });
  expect(normal.ended).toMatchObject({ code: codes.unavailable });
});

it("binds a source that can list as usual, without the mark", async () => {
  const source: ToolSource = { name: "api", list: () => Promise.resolve([counted("api/get")]) };
  const root = task("root", [{ alias: "get", target: "api/get" }]);
  const { evaluate } = evaluating([root], { root: callThrough }, { sources: [source] });
  const answers = { "api/get": [{ output: { got: 1 } }] };
  const { calls } = await evaluate("root", { alias: "get", args: {} }, { answers });
  expect(calls[1]?.issue.body).toMatchObject({ name: "api/get", mode: "mocked" });
  expect(calls[1]?.issue.body).not.toHaveProperty("unlisted");
});

const recorded = { "api/get": [{ input: { id: 1 }, output: { got: 1 } }] };

it.each([
  ["exactly", "one", "api/get", {}],
  ["by prefix", "one", "api/*", {}],
  ["even when it has an answer", "one", "api/get", recorded],
  ["when it is one of two the run binds", "root", "api/put", recorded],
])(
  "fails the run as unavailable when live names a tool of a source that cannot list %s",
  async (_, root, live, answers) => {
    const { evaluate, opened } = away();
    const { ended, calls } = await evaluate(root, { alias: "get", args: { id: 1 } }, { answers, live: [live] });
    expect(ended).toMatchObject({ code: codes.unavailable });
    expect(calls.map(({ issue }) => issue.body.name)).toEqual([root]);
    expect(opened).toEqual([]);
  },
);
