import { expect, it } from "vitest";

import { codes, type ToolSource } from "@quasit/core";

import { failure } from "./run-failure.js";
import { callThrough, counted, task, testEngine } from "./test-run-fixture.js";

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

it("fails as today when a needed tool of a source that cannot list has no answer", async () => {
  const { engine } = away();
  const answers = { "api/get": [{ output: { got: 1 } }] };
  const error = await failure(engine.invoke("root", { alias: "get", args: {} }, { test: { answers } }));
  expect(error.code).toBe(codes.unavailable);
  const normal = await failure(engine.invoke("one", { alias: "get", args: {} }));
  expect(normal.code).toBe(codes.unavailable);
  await expect(engine.invoke("one", { alias: "get", args: {} }, { test: { answers } })).resolves.toMatchObject({
    output: { out: { got: 1 } },
  });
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

it("fails a live call of a tool bound without its source with tool", async () => {
  const { engine } = away();
  const answers = { "api/get": [{ input: { id: 1 }, output: { got: 1 } }] };
  const test = { answers, live: ["api/get"] };
  const error = await failure(engine.invoke("one", { alias: "get", args: { id: 2 } }, { test }));
  expect(error.code).toBe(codes.tool);
});
