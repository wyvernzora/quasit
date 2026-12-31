import { expect, it } from "vitest";

import type { FixtureEdit } from "../../../src/saved/commands/request.js";
import { decodeCase, type StoredCase } from "../../../src/saved/save/authored.js";
import type { PreparedSave } from "../../../src/saved/save/prepare.js";
import { caseAt, id, observe, prepare, prepared, savedOver, taskAt, version } from "../../support/saved/saving.js";

type Fixture = StoredCase["fixtures"][number];

const mockOf = (target: Fixture["link"]["target"], spelling: string, outputText = "{}"): Fixture => ({
  kind: "mock",
  link: { spelling, target },
  outputText,
});
const task = (target: string) => ({ kind: "task", id: id(target) }) as const;

const context = {
  builtins: [{ id: id("k"), name: "kv/get" }],
  connections: [{ id: id("n"), name: "tickets" }],
};
const tasks = [
  { id: "a", name: "main" },
  { id: "b", name: "fetch" },
];

function fixturesOf({ newCases }: PreparedSave) {
  expect(newCases).toHaveLength(1);
  return newCases.map(({ authored }) => decodeCase(authored).fixtures).flat();
}

const answering = (...fixtures: readonly FixtureEdit[]) => ({ op: "editCase", caseId: "c", fixtures }) as const;
const mock = (select: string, outputText = "{}") => ({ kind: "mock", select, outputText }) as const;
const keep = (retain: number, outputText = "{}") => ({ kind: "mock", retain, outputText }) as const;

/** The draft with the case `c` of `a`, which has these fixtures. */
const draftWith = (...fixtures: readonly Fixture[]) =>
  observe({ tasks, cases: [{ id: "c", taskId: "a", name: "x", fixtures }], context });

it("saves the answers of a case that is created with its task, each for exactly what its name leads to", async () => {
  const fixtures = [
    { kind: "recorded", select: "helper", inputText: " {}", outputText: '{"a":-0}\r\n' },
    mock("kv/get", "broken"),
    mock("tickets/list/all"),
    mock("nowhere"),
  ] as const;
  const helper = { op: "createTask", name: "helper", source: "" } as const;
  const owner = { op: "createTask", name: "owner", source: "" } as const;
  const test = { op: "createCase", taskName: "owner", name: "x", inputText: "{}", expectedOutputText: " {}", fixtures };
  const saved = await prepared({ edits: [test as never, owner, helper] }, observe({ context }));
  const created = saved.members.tasks.find(({ name }) => name === "helper")?.id;
  expect(fixturesOf(saved)).toStrictEqual([
    {
      kind: "recorded",
      link: { spelling: "helper", target: task(created ?? "") },
      inputText: " {}",
      outputText: '{"a":-0}\r\n',
    },
    mockOf({ kind: "builtin", id: id("k") }, "kv/get", "broken"),
    mockOf({ kind: "connection", id: id("n"), tool: "list/all" }, "tickets/list/all"),
    mockOf({ kind: "unresolved" }, "nowhere"),
  ]);
  expect(saved.newCases.map(({ authored }) => decodeCase(authored).expectedOutputText)).toEqual([" {}"]);
  // Also the names that led nowhere, which something can have by the time that this is stored.
  const names = ["helper", "kv/get", "tickets/list/all", "nowhere"].map(name => ["task name", name]);
  expect(saved.guarded).toEqual(expect.arrayContaining([...names, ["task", created]]));
});

it("keeps what an edit does not give, and clears the expected output only for null", async () => {
  const given = { inputText: " {}", expectedOutputText: "{ }", fixtures: [mockOf(task("b"), "fetch")] };
  const observed = observe({ tasks, cases: [{ id: "c", taskId: "a", name: "x", ...given }] });
  const editing = async (change: object) => {
    const edits = [{ op: "editCase", caseId: "c", ...change }] as never;
    const { newCases } = await prepared({ versions: [caseAt("c")], edits }, observed);
    return newCases.map(({ authored }) => decodeCase(authored));
  };
  const all = { name: "x", taskId: "a", ...given };
  expect(await editing({ inputText: "{}" })).toEqual([{ ...all, inputText: "{}" }]);
  expect(await editing({ expectedOutputText: null })).toEqual([{ ...all, expectedOutputText: null }]);
  expect(await editing({ expectedOutputText: "" })).toEqual([{ ...all, expectedOutputText: "" }]);
  expect(await editing({ fixtures: [] })).toEqual([{ ...all, fixtures: [] }]);
  expect(await editing({ fixtures: [keep(0)] })).toEqual([]);
});

it("keeps a fixture for what it stood in for, wherever it is put and whatever has the name now", async () => {
  const start = draftWith(mockOf(task("b"), "fetch", "1"), mockOf({ kind: "builtin", id: id("k") }, "kv/get", "2"));
  const edits = [
    { op: "deleteTask", taskId: id("b"), cases: [], confirm: true },
    { op: "createTask", name: "fetch", source: "" },
    answering(keep(1, "2"), keep(0, "1"), mock("fetch")),
    { op: "renameCase", caseId: "c", name: "y" },
  ] as const;
  const saved = await prepared({ versions: [taskAt("b"), caseAt("c")], edits }, start);
  const created = saved.members.tasks.find(({ name }) => name === "fetch")?.id ?? "";
  expect(created).not.toBe("b");
  expect(fixturesOf(saved)).toEqual([
    mockOf({ kind: "builtin", id: id("k") }, "kv/get", "2"),
    mockOf(task("b"), "fetch", "1"),
    mockOf(task(created), "fetch"),
  ]);

  const later = savedOver(start, saved);
  const [seen] = later.draft.cases;
  const versions = [{ caseId: "c", versionId: seen?.version ?? version("") }];
  const moved = await prepared(
    { versions, reads: [taskAt("a")], edits: [{ op: "moveCase", caseId: "c", taskId: id("a") }] },
    later,
  );
  expect(moved.newCases).toEqual([]);
  // The index is that of the version that was seen, in which the first is now the tool.
  const again = await prepared({ versions, edits: [answering(keep(0))] }, later);
  expect(fixturesOf(again)).toEqual([mockOf({ kind: "builtin", id: id("k") }, "kv/get")]);
});

it("keeps a target that was never found until it is chosen anew", async () => {
  const observed = draftWith(mockOf({ kind: "unresolved" }, "fetch"));
  const kept = await prepared({ versions: [caseAt("c")], edits: [answering(keep(0, "[]"))] }, observed);
  expect(fixturesOf(kept)).toEqual([mockOf({ kind: "unresolved" }, "fetch", "[]")]);
  expect(kept.guarded).not.toContainEqual(["task name", "fetch"]);
  const chosen = await prepared({ versions: [caseAt("c")], edits: [answering(mock("fetch"))] }, observed);
  expect(fixturesOf(chosen)).toEqual([mockOf(task("b"), "fetch")]);
});

it.each([
  ["an index that the version does not have", [caseAt("c")], answering(mock("fetch"), keep(1))],
  [
    "an index in a case that is new",
    [],
    { op: "createCase", name: "y", inputText: "{}", fixtures: [keep(0), keep(0)] },
  ],
])("refuses to keep %s", async (_case, versions, edit) => {
  const edits = [edit.op === "createCase" ? { ...edit, taskId: "a" } : edit];
  const refused = prepare({ versions, reads: [taskAt("a")], edits }, draftWith(mockOf(task("b"), "fetch")));
  const pointer = `/edits/0/fixtures/${edit.op === "createCase" ? "0" : "1"}`;
  await expect(refused).rejects.toMatchObject({ reason: "malformed", pointer });
});

it("rests on nothing but its version for a case whose fixtures stay", async () => {
  const observed = draftWith(mockOf(task("b"), "fetch"));
  const edits = [{ op: "editCase", caseId: "c", inputText: "[]" }] as const;
  const { guarded } = await prepared({ versions: [caseAt("c")], edits }, observed);
  expect(guarded.toSorted()).toEqual([
    ["case name", "a", "x"],
    ["case", "c"],
    ["task", "a"],
  ]);
});
