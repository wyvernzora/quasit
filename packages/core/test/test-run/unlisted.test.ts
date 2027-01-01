import { expect, it } from "vitest";

import { codes, type JsonObject, type ToolBinding, type ToolSource } from "@quasit/core";

import { evaluating } from "../support/evaluating.js";
import { callThrough, counted, type Handler, task } from "../support/test-run.js";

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
  return { ...evaluating([task("root", tools)], { root: callThrough }, { sources: [source] }), state, conn };
}

/** An answer for the input exactly as the tool would receive it, with what the binding fixes after what was sent. */
const answering = (input: JsonObject) => ({ "api/get": [{ input, output: { got: 1 } }] });

it.each<[string, Partial<ToolBinding>, JsonObject, JsonObject]>([
  ["with only", { with: { ns: "a" } }, { id: 1 }, { id: 1, ns: "a" }],
  ["expected only", { expected }, { ns: "a", id: 1 }, { ns: "a", id: 1 }],
  ["with and expected", { with: { ns: "a" }, expected }, { id: 1 }, { id: 1, ns: "a" }],
])(
  "replays a binding with %s while its source is away as it ran while the source listed",
  async (_, binding, args, received) => {
    const { evaluate, state, conn } = toggled(binding);
    const plan = { answers: answering(received) };
    const listed = await evaluate("root", { alias: "get", args }, plan);
    state.away = true;
    const replayed = await evaluate("root", { alias: "get", args }, plan);
    expect(replayed.ended).toEqual({ out: { got: 1 } });
    expect(listed.ended).toEqual(replayed.ended);
    const before = listed.calls[1]?.issue;
    const after = replayed.calls[1]?.issue;
    expect(after?.body.input).toEqual(received);
    // The same call has the same name, so neither journal could tell it from the other.
    expect(after?.step).toEqual(before?.step);
    expect(after?.body).toMatchObject({ name: "api/get", mode: "pinned", unlisted: true });
    expect(before?.body).not.toHaveProperty("unlisted");
    expect(conn.execute).not.toHaveBeenCalled();
  },
);

const answers = answering({ ns: "a", id: 1 });

it("fails an answer that breaks the expected output while the source is away", async () => {
  const { evaluate, state } = toggled({ expected });
  state.away = true;
  const wrong = { "api/get": [{ output: { got: "one" } }] };
  const { ended } = await evaluate("root", { alias: "get", args: { ns: "a", id: 1 } }, { answers: wrong });
  expect(ended).toMatchObject({ code: codes.invalid });
});

it("fails at bind a `with` that breaks the expected input while the source is away", async () => {
  const { evaluate, state, opened } = toggled({ with: { ns: 1 }, expected });
  state.away = true;
  const { ended } = await evaluate("root", { alias: "get", args: { id: 1 } }, { answers });
  expect(ended).toMatchObject({ code: codes.invalid });
  expect(opened).toEqual([]);
});

it("fails two bindings of one tool that expect different contracts while the source is away", async () => {
  const other = { input: { type: "object" }, output };
  const list = () => Promise.reject(new Error("connection refused"));
  const tools = [
    { alias: "get", target: "api/get", expected },
    { alias: "again", target: "api/get", expected: other },
  ];
  const host = { sources: [{ name: "api", list }] };
  const { evaluate } = evaluating([task("root", tools)], { root: callThrough }, host);
  const { ended } = await evaluate("root", { alias: "get", args: { ns: "a", id: 1 } }, { answers });
  expect(ended).toMatchObject({ code: codes.invalid });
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
  const { evaluate } = evaluating([task("model", tools)], { model: look }, { sources });
  // Neither tool has an answer or is ever called.
  expect((await evaluate("model", {}, {})).ended).toEqual({});
  const narrowed = { ...input, properties: { id: input.properties.id }, required: ["id"] };
  expect(seen).toEqual([
    { name: "typed", description: "", input: narrowed, output, schemaTier: "foreign" },
    { name: "open", description: "", input: { type: "object" }, output: { type: "object" } },
  ]);
});
