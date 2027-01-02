import { expect, it } from "vitest";

import { setIdOf, taskIdOf } from "../../support/saved/by-name.js";
import { id, observe, prepare, prepared, taskAt } from "../../support/saved/saving.js";

const ops = setIdOf("ops");
const mail = setIdOf("mail");
const given = {
  tasks: [
    { id: "a", name: "ops/one" },
    { id: "b", name: "mail/one" },
    { id: "c", name: "two" },
  ],
};
const live = { tasks: [...given.tasks, { id: "d", name: "old/gone" }] };
const observed = observe({ ...given, live });

const renameTask = (taskId: string, name: string) => ({ op: "renameTask", taskId: id(taskId), name });
const moveTask = (taskId: string, setId: string | null) => ({ op: "moveTask", taskId: id(taskId), setId });

it("gives names and sets without another draft, beside edits that make one, and two tasks each other's name", async () => {
  const edits = [
    { op: "createSet", setId: taskIdOf("new set"), name: "News" },
    { op: "renameSet", setId: mail, name: "post" },
    { op: "moveTask", taskId: "a", setId: null },
    renameTask("a", "two"),
    renameTask("c", "one"),
  ];
  const labelled = await prepared({ edits }, observed);
  expect(labelled).toMatchObject({ isChanged: false, newTasks: [], guarded: [] });
  expect(labelled.labels).toEqual([
    { kind: "set", id: mail, name: "post" },
    { kind: "set", id: taskIdOf("new set"), name: "News" },
    { kind: "task", id: "a", name: "two", setId: null },
    { kind: "task", id: "c", name: "one", setId: null },
  ]);
  const both = [...edits, { op: "editTask", taskId: "b", source: "edited" }];
  expect(await prepared({ versions: [taskAt("b")], edits: both }, observed)).toMatchObject({
    ...{ isChanged: true, newTasks: [{ member: { id: "b" } }] },
    labels: labelled.labels,
  });
});

it.each<[string, readonly object[], string, string]>([
  ["a set that is called so in other letters", [{ op: "createSet", setId: taskIdOf("x"), name: "Ops" }], "Set", ops],
  ["a new task", [{ op: "createTask", name: "ops/ONE", source: "" }], "", "a"],
  ["another name", [renameTask("a", "two"), moveTask("a", null)], "", "c"],
  ["another set", [moveTask("b", ops)], "", "a"],
  ["a task that only Live has", [renameTask("a", "gone"), moveTask("a", setIdOf("old"))], "", "d"],
])("refuses %s where another has the name", async (_, edits, kind, actual) => {
  const failed = { precondition: `absent${kind}Name`, actual };
  expect(await prepare({ edits }, observed)).toMatchObject({ state: "conflict", failed });
});

it("leaves two tasks of one name alone, which only a rollback can bring about", async () => {
  const twins = observe({ tasks: [given.tasks[2], { id: "d", name: "two" }].filter(task => task !== undefined) });
  expect(await prepared({ edits: [renameTask("d", "two")] }, twins)).toMatchObject({ labels: [] });
  expect(await prepared({ edits: [{ op: "createTask", name: "three", source: "" }] }, twins)).toMatchObject({
    labels: [{ name: "three" }],
  });
});

it("deletes a set only once no task of the draft or of Live and no automation is in it", async () => {
  const deleting = (set: string) => ({ op: "deleteSet", setId: setIdOf(set) });
  const refusal = { reason: "set_not_empty" };
  await expect(prepare({ edits: [deleting("ops")] }, observed)).rejects.toMatchObject(refusal);
  await expect(prepare({ edits: [deleting("old")] }, observed)).rejects.toMatchObject(refusal);
  const emptied = [moveTask("a", mail), renameTask("a", "three"), deleting("ops")];
  const used = observe({ ...given, automationSets: [ops] });
  await expect(prepare({ edits: emptied }, used)).rejects.toMatchObject(refusal);
  expect((await prepared({ edits: emptied }, observed)).labels).toContainEqual({ kind: "set", id: ops, name: null });
});

it.each([
  ["an ID that a set had", [{ op: "createSet", setId: ops, name: "new" }], "used_id", "/edits/0/setId"],
  ["a set that is not there", [moveTask("a", "nowhere")], "unknown_set", "/edits"],
  [
    "a set that is not there, by another name",
    [{ op: "renameSet", setId: "x", name: "y" }],
    "unknown_set",
    "/edits/0/setId",
  ],
  ["a task that is not there", [renameTask("nobody", "x")], "unknown_task", "/edits/0/taskId"],
  [
    "two sets one name",
    ["x", "X"].map(name => ({ op: "createSet", setId: taskIdOf(name), name })),
    "duplicate",
    "/edits",
  ],
])("refuses %s", async (_, edits, reason, pointer) => {
  await expect(prepare({ edits }, observed)).rejects.toMatchObject({ reason, pointer });
});
