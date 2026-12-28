import { expect, it } from "vitest";

import { codes, type ToolSource } from "@quasit/core";

import { failure } from "../support/run-failure.js";
import { callThrough, counted, task, testEngine } from "../support/test-run.js";

/** A root bound to two tools of a source that cannot list, and a root bound to only the first. */
function away() {
  const list = () => Promise.reject(new Error("connection refused"));
  const source: ToolSource = { name: "api", list };
  const get = { alias: "get", target: "api/get" };
  const both = [get, { alias: "put", target: "api/put" }];
  return testEngine(
    [task("root", both), task("one", [get])],
    { root: callThrough, one: callThrough },
    {
      sources: [source],
    },
  );
}

it("binds a source's needed tools that all have answers when it cannot list, and marks them", async () => {
  const { engine, starts } = away();
  const answers = { "api/get": [{ input: { id: 1 }, output: { got: 1 } }], "api/put": [{ output: {} }] };
  const { runId, output } = await engine.invoke("root", { alias: "get", args: { id: 1 } }, { test: { answers } });
  expect(output).toEqual({ out: { got: 1 } });
  expect((await starts(runId))[1]).toMatchObject({ name: "api/get", mode: "pinned", unlisted: true });
});

it("binds an unanswered tool of a source that cannot list, and refuses it only when it is called", async () => {
  const { engine, starts } = away();
  const answers = { "api/get": [{ output: { got: 1 } }] };
  // `api/put` has no answer, and the run never calls it.
  const { runId, output } = await engine.invoke("root", { alias: "get", args: {} }, { test: { answers } });
  expect(output).toEqual({ out: { got: 1 } });
  expect((await starts(runId)).map(start => start.name)).toEqual(["root", "api/get"]);
  const refused = await failure(engine.invoke("root", { alias: "put", args: {} }, { test: { answers } }));
  expect(refused.code).toBe(codes.tool);
  expect((await starts(refused.runId))[1]).toMatchObject({ name: "api/put", mode: "refused", unlisted: true });
  const normal = await failure(engine.invoke("one", { alias: "get", args: {} }));
  expect(normal.code).toBe(codes.unavailable);
});

it("binds a source that can list as usual, without the mark", async () => {
  const conn = counted("api/get");
  const source: ToolSource = { name: "api", list: () => Promise.resolve([conn]) };
  const { engine, starts } = testEngine(
    [task("root", [{ alias: "get", target: "api/get" }])],
    { root: callThrough },
    {
      sources: [source],
    },
  );
  const answers = { "api/get": [{ output: { got: 1 } }] };
  const { runId } = await engine.invoke("root", { alias: "get", args: {} }, { test: { answers } });
  const start = (await starts(runId))[1];
  expect(start).toMatchObject({ mode: "mocked" });
  expect(start && "unlisted" in start).toBe(false);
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
    const { engine, opened } = away();
    const test = { answers, live: [live] };
    const error = await failure(engine.invoke(root, { alias: "get", args: { id: 1 } }, { test }));
    expect(error.code).toBe(codes.unavailable);
    expect(opened).toEqual([]);
  },
);
