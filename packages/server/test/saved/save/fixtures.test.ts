import { expect, it } from "vitest";

import { type CaseFields, decodeCase } from "../../../src/saved/save/authored.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { caseAt, id, observe, prepared } from "../../support/saved/saving.js";

type Fixture = CaseFields["fixtures"][number];

const mockOf = (target: Fixture["target"], outputText = "{}"): Fixture => ({ kind: "mock", target, outputText });
const tasks = [
  { id: "a", name: "main" },
  { id: "b", name: "fetch" },
];
const ofFetch = mockOf({ kind: "task", id: id("b") });

it("saves the answers of a case that is created with its task, each for exactly its target", async () => {
  const helper = { kind: "task", id: taskIdOf("helper") } as const;
  const fixtures = [
    { kind: "recorded", target: helper, inputText: " {}", outputText: '{"a":-0}\r\n' },
    mockOf({ kind: "builtin", id: id("k") }, "broken"),
    mockOf({ kind: "connection", id: id("n"), tool: "list/all" }),
    mockOf({ kind: "task", id: id("gone") }),
  ] as const;
  const create = (name: string) => ({ op: "createTask", name, source: "" });
  const given = { name: "x", inputText: "{}", expectedOutputText: " {}", fixtures };
  const test = { op: "createCase", taskId: taskIdOf("owner"), ...given };
  const { newCases } = await prepared({ edits: [test, create("owner"), create("helper")] }, observe({}));
  expect(newCases.map(({ authored }) => decodeCase(authored))).toStrictEqual([{ ...given, taskId: taskIdOf("owner") }]);
});

it("keeps what an edit does not give, and clears the expected output only for null", async () => {
  const given = { inputText: " {}", expectedOutputText: "{ }", fixtures: [ofFetch] };
  const observed = observe({ tasks, cases: [{ id: "c", taskId: "a", name: "x", ...given }] });
  const editing = async (change: object) => {
    const { newCases } = await prepared(
      { versions: [caseAt("c")], edits: [{ op: "editCase", caseId: "c", ...change }] },
      observed,
    );
    return newCases.map(({ authored }) => decodeCase(authored));
  };
  const all = { name: "x", taskId: "a", ...given };
  expect(await editing({ inputText: "{}" })).toEqual([{ ...all, inputText: "{}" }]);
  expect(await editing({ expectedOutputText: null })).toEqual([{ ...all, expectedOutputText: null }]);
  expect(await editing({ expectedOutputText: "" })).toEqual([{ ...all, expectedOutputText: "" }]);
  expect(await editing({ fixtures: [] })).toEqual([{ ...all, fixtures: [] }]);
  expect(await editing({ fixtures: [ofFetch] })).toEqual([]);
});

it("rests on nothing but its version and its owner for a case whose fixtures stay", async () => {
  const observed = observe({ tasks, cases: [{ id: "c", taskId: "a", name: "x", fixtures: [ofFetch] }] });
  const edits = [{ op: "editCase", caseId: "c", inputText: "[]" }];
  const { guarded } = await prepared({ versions: [caseAt("c")], edits }, observed);
  expect(guarded.toSorted()).toEqual([
    ["case name", "a", "x"],
    ["case", "c"],
    ["task", "a"],
  ]);
});
