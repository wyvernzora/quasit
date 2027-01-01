import { expect, it } from "vitest";

import type { Edit } from "../../../src/saved/commands/request.js";
import { prepareSave } from "../../../src/saved/save/prepare.js";
import {
  accept,
  caseAt,
  id,
  observe,
  prepare,
  prepared,
  requestText,
  savedOver,
  type Sent,
  taskAt,
  version,
} from "../../support/saved/saving.js";

const tasks = [
  { id: "a", name: "one" },
  { id: "b", name: "two" },
];
const cases = [
  { id: "c", taskId: "a", name: "x" },
  { id: "d", taskId: "b", name: "x" },
];
const draft = { tasks, cases };
const create = { op: "createTask", name: "three", source: "" } as const;

it("moves and renames a case, and rests on both tasks and both names", async () => {
  const edits = [
    { op: "moveCase", caseId: "c", taskId: id("b") },
    { op: "renameCase", caseId: "c", name: "y" },
  ] as const;
  const saved = await prepared({ versions: [caseAt("c")], reads: [taskAt("b")], edits }, observe(draft));
  expect(saved.members.cases.find(one => one.id === "c")).toMatchObject({ taskId: "b", name: "y" });
  expect(saved.newTasks).toEqual([]);
  expect(saved.guarded.toSorted()).toEqual([
    ["case name", "a", "x"],
    ["case name", "b", "y"],
    ["case", "c"],
    ["task", "a"],
    ["task", "b"],
  ]);
});

it("rests on the names that a rename, a creation and a removal of a task give and take", async () => {
  const edits = [
    { op: "renameTask", taskId: id("a"), name: "uno" },
    { op: "createTask", name: "three", source: "" },
    { op: "deleteTask", taskId: id("b"), cases: [caseAt("d")], confirm: true },
  ] as const;
  const { guarded } = await prepared({ versions: [taskAt("a"), taskAt("b")], edits }, observe(draft));
  const names = guarded.filter(([kind]) => kind === "task name").map(([, name]) => name);
  expect(names.toSorted()).toEqual(["one", "three", "two", "uno"]);
});

it("rests on each read and each absent name that a request lists, though no edit touches them", async () => {
  const sent = { reads: [taskAt("b"), caseAt("d")], absentNames: ["free"], edits: [create] as const };
  const { guarded } = await prepared(sent, observe(draft));
  expect(guarded).toEqual(
    expect.arrayContaining([
      ["task", "b"],
      ["case", "d"],
      ["task name", "free"],
    ]),
  );
});

it.each<[string, Omit<Sent, "edits">, readonly Edit[]]>([
  ["edits to what it was", { versions: [caseAt("c")] }, [{ op: "editCase", caseId: "c", inputText: "{}" }]],
  ["reads", { reads: [caseAt("c")] }, []],
])("rests on the owner of a case that a request %s, beside another change", async (_does, sent, edits) => {
  const observed = observe({ ...draft, live: draft });
  const saved = await prepared({ ...sent, edits: [create, ...edits] }, observed);
  expect(saved).toMatchObject({ isChanged: true, newCases: [] });
  expect(saved.guarded).toContainEqual(["task", "a"]);
});

it("removes a task with every case that was seen, and no other", async () => {
  const removal = { op: "deleteTask", taskId: id("a"), cases: [caseAt("c")], confirm: true } as const;
  const sent = { versions: [taskAt("a")], edits: [removal] };
  const saved = await prepared(sent, observe(draft));
  expect([...saved.members.tasks, ...saved.members.cases].map(member => member.id)).toEqual(["b", "d"]);
  expect(saved.guarded).toContainEqual(["case inventory", "a"]);

  const late = { id: "e", taskId: "a", name: "late" };
  expect(await prepare(sent, observe({ tasks, cases: [...cases, late] }))).toMatchObject({
    failed: { precondition: "caseInventory", taskId: "a", actual: [caseAt("c"), caseAt("e")] },
  });
});

it("discards a member to its version in Live, or out of the draft where Live has none", async () => {
  const live = { tasks: [{ id: "a", name: "one", version: "a-v0" }], cases: [] };
  const observed = observe({ ...draft, live });
  const edits = [
    { op: "discardTask", taskId: id("a"), liveVersionId: version("a-v0"), cases: [caseAt("c")], confirm: true },
    { op: "discardCase", caseId: "c", liveVersionId: null, confirm: true },
  ] as const;
  const saved = await prepared({ versions: [taskAt("a"), caseAt("c")], edits }, observed);
  expect(saved.members.tasks).toEqual([observed.live.tasks[0], observed.draft.tasks[1]]);
  expect(saved.members.cases.map(one => one.id)).toEqual(["d"]);
  expect([saved.newTasks, saved.newCases]).toEqual([[], []]);

  const restored = await prepared({ edits: [{ ...edits[0], cases: [] }] }, observe({ live }));
  expect(restored.members.tasks).toEqual(observed.live.tasks);
});

it("discards the whole draft only as both heads were seen", async () => {
  const live = { tasks: [{ id: "a", name: "one", version: "a-v0" }] };
  const edits = [{ op: "discardDraft", draftId: "d41", liveId: "a40", confirm: true }] as const;
  const observed = observe({ ...draft, live });
  expect((await prepared({ edits }, observed)).members).toEqual(observed.live);
  for (const [heads, precondition] of [
    [{ draftSeq: 42n }, "draftSeq"],
    [{ draftId: "d42" }, "draftId"],
    [{ liveId: "a41" }, "liveId"],
  ] as const) {
    expect(await prepare({ edits }, observe({ ...draft, live, heads }))).toMatchObject({ failed: { precondition } });
  }
});

it.each<[string, Sent, object, object]>([
  ["a newer publication", { edits: [create] }, { heads: { codeSeq: 42n } }, { precondition: "codeSeq", actual: "42" }],
  [
    "a stale read",
    { reads: [taskAt("a", "a-v0")], edits: [create] },
    {},
    { precondition: "read", taskId: "a", expected: "a-v0", actual: "a-v1" },
  ],
  [
    "a case to remove that was seen in another version",
    {
      versions: [taskAt("a")],
      edits: [{ op: "deleteTask", taskId: "a", cases: [caseAt("c", "c-v0")], confirm: true }],
    },
    {},
    { precondition: "caseInventory", taskId: "a", actual: [caseAt("c")] },
  ],
  [
    "a taken name that was not listed",
    { edits: [{ ...create, name: "one" }] },
    {},
    { precondition: "absentName", name: "one", actual: "a" },
  ],
  [
    "a taken name of a case",
    { reads: [taskAt("a")], edits: [{ op: "createCase", taskId: "a", name: "x", inputText: "" }] },
    {},
    { precondition: "absentCaseName", taskId: "a", name: "x", actual: "c" },
  ],
])("tells of %s", async (_case, sent, given, failed) => {
  expect(await prepare(sent, observe({ ...draft, ...given }))).toMatchObject({ state: "conflict", failed });
});

it.each([
  ["two tasks one name", [create, create], "duplicate"],
  [
    "a case to a task that is removed",
    [
      { op: "deleteTask", taskId: "a", cases: [caseAt("c")], confirm: true },
      { op: "createCase", taskId: "a", name: "new", inputText: "" },
    ],
    "ownerless",
  ],
])("refuses edits that give %s", async (_case, edits, reason) => {
  await expect(prepare({ versions: [taskAt("a")], edits }, observe(draft))).rejects.toMatchObject({ reason });
});

it.each<[string, readonly unknown[], object, string]>([
  ["a new task the name of a built-in tool", [create, { ...create, name: "kv/get" }], {}, "/edits/1/name"],
  ["a task a name inside a connection", [{ op: "renameTask", taskId: "a", name: "mail/x" }], {}, "/edits/0/name"],
  [
    "no name, beside a task inside a later connection",
    [create],
    { tasks: [...tasks, { id: "e", name: "mail/x" }] },
    "",
  ],
])("refuses edits that give %s", async (_case, edits, given, pointer) => {
  const context = { builtins: [{ id: id("k"), name: "kv/get" }], connections: [{ id: id("m"), name: "mail" }] };
  const sent = { versions: [taskAt("a")], edits };
  await expect(prepare(sent, observe({ ...draft, ...given, context }))).rejects.toMatchObject({
    ...{ name: "SaveRefusal", reason: "reserved_name", pointer },
  });
});

it("lets two tasks change names in one request", async () => {
  const edits = [
    { op: "renameTask", taskId: id("a"), name: "two" },
    { op: "renameTask", taskId: id("b"), name: "one" },
  ] as const;
  const { members } = await prepared({ versions: [taskAt("a"), taskAt("b")], edits }, observe(draft));
  expect(members.tasks.map(({ name }) => name)).toEqual(["two", "one"]);
});

it("prepares one command twice to one whole result, and on a later draft with the same IDs and guards", async () => {
  const start = observe(draft);
  const edits = [
    create,
    { op: "createCase", taskName: "three", name: "z", inputText: "{}" },
    { op: "editTask", taskId: "a", source: "edited" },
  ];
  const command = await accept(requestText({ versions: [taskAt("a")], edits }));
  const first = prepareSave(command, start);
  expect(prepareSave(command, start)).toStrictEqual(first);

  const other = await prepared(
    { versions: [caseAt("d")], edits: [{ op: "deleteCase", caseId: "d", confirm: true }] },
    start,
  );
  const base = { ...start.heads, draftId: "d42", draftSeq: 42n };
  const second = prepareSave(command, { ...savedOver(start, other), heads: base });
  if (first.state !== "prepared" || second.state !== "prepared") {
    throw new Error("Expected both to be prepared");
  }
  const { newTasks, newCases, guarded } = first;
  expect([newTasks.length, newCases.length]).toEqual([2, 1]);
  expect(second).toMatchObject({ base, newTasks, newCases, guarded });
  expect(second.members.cases.map(one => one.name)).toEqual(["x", "z"]);
  expect(second.draftId).not.toBe(first.draftId);
});
