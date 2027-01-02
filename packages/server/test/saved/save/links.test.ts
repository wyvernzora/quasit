import { expect, it } from "vitest";

import { decodeTask } from "../../../src/saved/save/authored.js";
import type { PreparedSave } from "../../../src/saved/save/prepare.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { id, observe, prepare, prepared, taskAt } from "../../support/saved/saving.js";

const linkedTo = (taskId: string) => ({ alias: "call", target: { kind: "task", id: id(taskId) } }) as const;

function toolsOf({ newTasks }: PreparedSave, taskId: string) {
  const task = newTasks.find(({ member }) => member.id === taskId);
  return task && decodeTask(task.authored).tools;
}

it.each(["in this order", "in the other order"])("links tasks that are created together, %s", async order => {
  const create = (name: string, other: string) =>
    ({ op: "createTask", name, source: "", tools: [linkedTo(taskIdOf(other))] }) as const;
  const test = { op: "createCase", taskId: taskIdOf("two"), name: "x", inputText: "{}" } as const;
  const edits = [test, create("one", "two"), create("two", "one")];
  const saved = await prepared({ edits: order === "in this order" ? edits : edits.toReversed() }, observe({}));
  expect(toolsOf(saved, taskIdOf("one"))).toEqual([linkedTo(taskIdOf("two"))]);
  expect(toolsOf(saved, taskIdOf("two"))).toEqual([linkedTo(taskIdOf("one"))]);
  expect(saved.members.cases).toMatchObject([{ taskId: taskIdOf("two") }]);
});

it("saves a link whose target is not there, and rests on no target", async () => {
  const observed = observe({
    tasks: [
      { id: "a", name: "main" },
      { id: "b", name: "fetch" },
    ],
  });
  const tools = [linkedTo("gone"), { ...linkedTo("b"), alias: "other" }];
  const saved = await prepared({ versions: [taskAt("a")], edits: [{ op: "editTask", taskId: "a", tools }] }, observed);
  expect(toolsOf(saved, "a")).toEqual(tools);
  expect(saved.guarded).toEqual([
    ["task", "a"],
    ["task name", "main"],
  ]);
});

it.each(["draft", "live"])("refuses to create a task with the ID of one of the %s", async where => {
  const members = { tasks: [{ id: taskIdOf("one"), name: "other" }] };
  const observed = observe(where === "draft" ? members : { live: members });
  const refused = prepare({ edits: [{ op: "createTask", name: "one", source: "" }] }, observed);
  await expect(refused).rejects.toMatchObject({ reason: "used_id", pointer: "/edits/0/taskId" });
});
