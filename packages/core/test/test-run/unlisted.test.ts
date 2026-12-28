import { expect, it } from "vitest";

import { codes, type ToolBinding, type ToolSource } from "@quasit/core";

import { failure } from "../support/run-failure.js";
import { callThrough, counted, type Handler, task, testEngine } from "../support/test-run.js";

const input = {
  type: "object",
  properties: { ns: { type: "string" }, id: { type: "integer" } },
  required: ["ns", "id"],
  additionalProperties: false,
};
const output = {
  type: "object",
  properties: { got: { type: "integer" } },
  required: ["got"],
  additionalProperties: false,
};
const expected = { input, output };

/** A root bound to `api/get` by the binding, over a source that lists `api/get` until it is turned away. */
function toggled(binding: Partial<ToolBinding>) {
  const state = { away: false };
  const conn = counted("api/get", input, output);
  const list = () => (state.away ? Promise.reject(new Error("connection refused")) : Promise.resolve([conn]));
  const source: ToolSource = { name: "api", list };
  const tools = [{ alias: "get", target: "api/get", ...binding }];
  const fixture = testEngine([task("root", tools)], { root: callThrough }, { sources: [source] });
  return { ...fixture, state, conn };
}

const answers = { "api/get": [{ input: { ns: "a", id: 1 }, output: { got: 1 } }] };

it.each([
  ["with only", { with: { ns: "a" } }, { id: 1 }],
  ["expected only", { expected }, { ns: "a", id: 1 }],
  ["with and expected", { with: { ns: "a" }, expected }, { id: 1 }],
])("replays a binding with %s while its source is away as it ran while the source listed", async (_, binding, args) => {
  const { engine, starts, state, conn } = toggled(binding);
  const listed = await engine.invoke("root", { alias: "get", args }, { test: { answers } });
  state.away = true;
  const replayed = await engine.invoke("root", { alias: "get", args }, { test: { answers } });
  expect(replayed.output).toEqual({ out: { got: 1 } });
  expect(replayed.output).toEqual(listed.output);
  const before = (await starts(listed.runId))[1];
  const after = (await starts(replayed.runId))[1];
  expect(after?.input).toEqual(before?.input);
  expect(after).toMatchObject({ name: "api/get", mode: "pinned", unlisted: true });
  expect(conn.execute).not.toHaveBeenCalled();
});

it("fails an answer that breaks the expected output while the source is away", async () => {
  const { engine, state } = toggled({ expected });
  state.away = true;
  const wrong = { "api/get": [{ output: { got: "one" } }] };
  const error = await failure(
    engine.invoke("root", { alias: "get", args: { ns: "a", id: 1 } }, { test: { answers: wrong } }),
  );
  expect(error.code).toBe(codes.invalid);
});

it("fails at bind a `with` that breaks the expected input while the source is away", async () => {
  const { engine, state, opened } = toggled({ with: { ns: 1 }, expected });
  state.away = true;
  const error = await failure(engine.invoke("root", { alias: "get", args: { id: 1 } }, { test: { answers } }));
  expect(error.code).toBe(codes.invalid);
  expect(opened).toEqual([]);
});

it("fails two bindings of one tool that expect different contracts while the source is away", async () => {
  const other = { input: { type: "object" }, output };
  const list = () => Promise.reject(new Error("connection refused"));
  const tools = [
    { alias: "get", target: "api/get", expected },
    { alias: "again", target: "api/get", expected: other },
  ];
  const { engine } = testEngine([task("root", tools)], { root: callThrough }, { sources: [{ name: "api", list }] });
  const error = await failure(engine.invoke("root", { alias: "get", args: { ns: "a", id: 1 } }, { test: { answers } }));
  expect(error.code).toBe(codes.invalid);
});

it("shows a task the tools of a source that cannot list, with the contract each binding expects", async () => {
  const list = () => Promise.reject(new Error("connection refused"));
  const tools = [
    { alias: "typed", target: "api/get", with: { ns: "a" }, expected },
    { alias: "open", target: "api/put" },
  ];
  let seen: unknown;
  const look: Handler = invocation => {
    seen = invocation.tools;
    return Promise.resolve({});
  };
  const sources = [{ name: "api", list }];
  const { engine } = testEngine([task("model", tools)], { model: look }, { sources });
  // Neither tool has an answer or is ever called.
  await expect(engine.invoke("model", {}, { test: {} })).resolves.toMatchObject({ output: {} });
  const narrowed = { ...input, properties: { id: input.properties.id }, required: ["id"] };
  expect(seen).toEqual([
    { name: "typed", description: "", input: narrowed, output, schemaTier: "foreign" },
    { name: "open", description: "", input: { type: "object" }, output: { type: "object" } },
  ]);
});
