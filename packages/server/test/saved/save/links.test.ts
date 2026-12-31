import { expect, it } from "vitest";

import type { ToolEdit } from "../../../src/saved/commands/request.js";
import type { LinkedBinding } from "../../../src/saved/link/target.js";
import { decodeTask } from "../../../src/saved/save/authored.js";
import type { PreparedSave } from "../../../src/saved/save/prepare.js";
import { id, observe, prepare, prepared, savedOver, taskAt } from "../../support/saved/saving.js";

const linkedTo = (target: string, spelling: string): LinkedBinding => ({
  alias: "call",
  link: { spelling, target: { kind: "task", id: id(target) } },
});

function toolsOf({ newTasks }: PreparedSave, name: string) {
  const task = newTasks.find(({ member }) => member.name === name);
  return task && decodeTask(task.authored).tools;
}

const editTools = (tool: ToolEdit) => ({ op: "editTask", taskId: id("a"), tools: [tool] }) as const;

it("keeps a link by identity when its target is renamed and its spelling is taken, until it is chosen anew", async () => {
  const caller = { id: "a", name: "main", tools: [linkedTo("b", "fetch")] };
  const start = observe({ tasks: [caller, { id: "b", name: "fetch" }] });
  const renaming = await prepared(
    {
      versions: [taskAt("b")],
      edits: [
        { op: "renameTask", taskId: id("b"), name: "fetch-old" },
        { op: "createTask", name: "fetch", source: "" },
      ],
    },
    start,
  );
  const observed = savedOver(start, renaming);
  const created = renaming.newTasks.find(({ member }) => member.name === "fetch")?.member.id;
  expect(observed.draft.tasks[0]).toEqual(start.draft.tasks[0]);

  const kept = await prepared(
    { versions: [taskAt("a")], edits: [editTools({ alias: "again", retain: "call" })] },
    observed,
  );
  expect(toolsOf(kept, "main")).toEqual([{ ...linkedTo("b", "fetch"), alias: "again" }]);

  const chosen = await prepared(
    { versions: [taskAt("a")], edits: [editTools({ alias: "call", select: "fetch" })] },
    observed,
  );
  expect(toolsOf(chosen, "main")).toEqual([linkedTo(created ?? "", "fetch")]);
  expect(chosen.guarded).toEqual(
    expect.arrayContaining([
      ["task name", "fetch"],
      ["task", created],
    ]),
  );
  expect(kept.guarded).not.toContainEqual(["task name", "fetch"]);
});

it.each(["in this order", "in the other order"])("links tasks that are created together, %s", async order => {
  const create = (name: string, select: string) =>
    ({ op: "createTask", name, source: "", tools: [{ alias: "call", select }] }) as const;
  const test = { op: "createCase", taskName: "two", name: "x", inputText: "{}" } as const;
  const edits = [test, create("one", "two"), create("two", "one")];
  const saved = await prepared({ edits: order === "in this order" ? edits : edits.toReversed() }, observe({}));
  const idOf = (name: string) => saved.members.tasks.find(task => task.name === name)?.id ?? "";
  expect(toolsOf(saved, "one")).toEqual([linkedTo(idOf("two"), "two")]);
  expect(toolsOf(saved, "two")).toEqual([linkedTo(idOf("one"), "one")]);
  expect(saved.members.cases).toMatchObject([{ taskId: idOf("two") }]);
});

it("keeps an unresolved link as it is after something has its name", async () => {
  const link = { spelling: "fetch", target: { kind: "unresolved" } } as const;
  const tasks = [
    { id: "a", name: "main", tools: [{ alias: "call", link }] },
    { id: "b", name: "fetch" },
  ];
  const edit = { ...editTools({ alias: "call", retain: "call", with: { limit: 1 } }) };
  const saved = await prepared({ versions: [taskAt("a")], edits: [edit] }, observe({ tasks }));
  expect(toolsOf(saved, "main")).toEqual([{ alias: "call", link, with: { limit: 1 } }]);
});

it("refuses to keep a link that the original does not have", async () => {
  const observed = observe({ tasks: [{ id: "a", name: "main" }] });
  const refused = prepare({ versions: [taskAt("a")], edits: [editTools({ alias: "call", retain: "call" })] }, observed);
  await expect(refused).rejects.toMatchObject({ reason: "malformed", pointer: "/edits/0/tools" });
});

it.each([
  [
    "a connection that core would not register",
    { connections: [{ id: id("c"), name: "a/b" }] },
    "empty or has a slash",
  ],
  ["a task inside a connection", { connections: [{ id: id("c"), name: "kv" }] }, "named inside the connection: kv"],
  ["a task named as a built-in tool", { builtins: [{ id: id("k"), name: "kv/get" }] }, "Duplicate tool name: kv/get"],
])("refuses a set with %s, also when nothing uses it", async (_case, context, message) => {
  const edits = [{ op: "createTask", name: "kv/get", source: "" }];
  await expect(prepare({ edits }, observe({ context }))).rejects.toThrow(message);
});
