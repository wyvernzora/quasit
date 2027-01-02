import { expect, test } from "vitest";

import type { ToolList } from "@quasit/api/internal";

import type { Found } from "../../../src/draft/findings.js";
import type { EditedTool } from "../../../src/draft/task-values.js";
import { offeredTo } from "../../../src/task/grant-tool/offered.js";
import { connectionSet } from "../../../src/task/grant-tool/sets.js";
import { namedTools } from "../../../src/task/grant-tool/tools.js";
import { setBoxes } from "../../../src/task/may-call/boxes.js";
import { areWritesKnown, faultMarks, groupTick, rowGroups, toolRows } from "../../../src/task/may-call/rows.js";
import { savedTask } from "../../support/saved-draft.js";

const tasks = new Map(
  ["caller", "helper", "me"].map(name => {
    const tools = name === "caller" ? [{ alias: "me", target: { kind: "task", id: "me" } as const }] : [];
    return [name, savedTask({ taskId: name, name, tools })];
  }),
);
const connections = [
  { connectionId: "c1", name: "crm" },
  { connectionId: "c2", name: "mail" },
] as never;
const linked = { tasks, connections, builtins: [{ id: "b1", name: "kv/get" }] };
const named = (name: string, readOnly: boolean) => ({ name, readOnly, input: {} });
const list = {
  builtins: [{ id: "b1", ...named("kv/get", true) }],
  connections: [
    { connectionId: "c1", state: "listed", tools: [named("find", true), named("list", true), named("set", false)] },
    { connectionId: "c2", state: "unknown", tools: [] },
  ],
} as unknown as ToolList;

const crm = (tool: string, alias = tool, more: Partial<EditedTool> = {}): EditedTool => ({
  ...{ alias, target: { kind: "connection", id: "c1", tool }, ...more },
});
const other = (kind: "task" | "builtin", id: string): EditedTool => ({ alias: id, target: { kind, id } });
const mail: EditedTool = { alias: "send", target: { kind: "connection", id: "c2", tool: "send" } };
const lost: EditedTool = { alias: "lost", target: { kind: "connection", id: "c9", tool: "send" } };
const text = { withText: "{" };

const finding = (alias: string, code: string) => ({ alias, code, field: "tools", message: code + "\nwhy" });
const foundOf = (...findings: object[]) => ({ state: "found", report: { findings } }) as unknown as Found;

/** The rows of a task that is granted `tools`, as the tools were read, or not read yet. */
function rowsOf(tools: readonly EditedTool[], found = foundOf(), read: ToolList | null = list) {
  const offered = offeredTo("me", linked, read ? namedTools(read, linked) : []);
  return toolRows(tools, offered, { known: { linked, tools: read ?? undefined, unbuilt: [] }, found });
}
const silent = [connectionSet("c2", "mail")];
const told = (boxes: ReturnType<typeof setBoxes>["boxes"]) =>
  boxes.map(({ set, line, isFaulty }) => [set.name, line.map(part => part.text).join(", "), isFaulty]);
const boxesOf = (...given: Parameters<typeof rowsOf>) => setBoxes(rowsOf(...given), { unbuilt: [], silent });

test("grants become a box for each set, which counts what reads and writes, and the other sets tell what they have", () => {
  const { boxes, others } = boxesOf([crm("set"), crm("find"), crm("list"), other("task", "helper")]);
  expect(told(boxes)).toEqual([
    ["Default", "1 task", false],
    ["crm", "2 read, 1 write", false],
  ]);
  expect(boxes[1]?.line.map(({ warns }) => warns ?? false)).toEqual([false, true]);
  expect(told(others)).toEqual([
    ["mail", "Not answering", false],
    ["Built in", "1 read", false],
  ]);
});

test("a box counts tools alone until it is known of each whether it writes", () => {
  const unread = setBoxes(rowsOf([crm("set"), crm("find")], foundOf(), null), { unbuilt: [], silent: [] });
  expect(told(unread.boxes)).toEqual([["crm", "2 tools", false]]);
});

test("the tools are to be asked for while a granted one is not known to read or to write", () => {
  const isKnown = (tool: EditedTool, read: ToolList | null = list) =>
    areWritesKnown(rowsOf([tool], foundOf(), read).filter(row => row.tool));
  expect([isKnown(crm("set"), null), isKnown(crm("set")), isKnown(crm("find"))]).toEqual([false, true, true]);
  expect(isKnown(other("task", "helper"), null)).toBe(true);
});

test("a box tells each fault in it, and what leads to no connection or task is in a box of its own", () => {
  const tools = [crm("find"), crm("old"), crm("set", "set", text), crm("list"), mail, lost, other("task", "t9")];
  const found = foundOf(finding("list", "invalid_pins"), finding("old", "missing_tool"));
  const { boxes } = setBoxes(rowsOf(tools, found), { unbuilt: ["c2"], silent });
  expect(told(boxes)).toEqual([
    ["crm", "2 read, 1 write, 1 does not exist, 1 pinned text is no JSON, 1 needs a correction", true],
    ["mail", "1 tool, broken", true],
    ["Does not exist", "1 task, 1 tool", true],
  ]);
});

test("a tool that the check did not find is gone before the tools were read", () => {
  const row = rowsOf([crm("old")], foundOf(finding("old", "missing_tool")), null).find(({ tool }) => tool);
  expect(row).toMatchObject({ line: "Does not exist", fault: { isGone: true } });
});

test("a tool that is not listed is gone only once it is known which connections there are", () => {
  const isGone = (isRead: boolean) => {
    const known = { linked: { ...linked, connections: isRead ? connections : undefined }, tools: list, unbuilt: [] };
    return toolRows([crm("old")], [], { known, found: foundOf() })[0]?.fault?.isGone ?? false;
  };
  expect([isGone(true), isGone(false)]).toEqual([true, false]);
});

test("a fault stands where what it is about is shown, with its lines", () => {
  const expected = { input: {}, output: {} } as never;
  const tools = [crm("find", "a"), crm("list", "b", { expected }), crm("set", "c")];
  const found = foundOf(finding("a", "invalid_pins"), finding("b", "incompatible"), finding("c", "not_granted"));
  expect(rowsOf(tools, found).flatMap(({ fault }) => fault ?? [])).toEqual([
    { isGone: false, isText: false, pinned: "a: invalid_pins\nwhy" },
    { isGone: false, isText: false, expected: "b: incompatible\nwhy" },
    { isGone: false, isText: false, target: "c: not_granted\nwhy" },
  ]);
});

test("two grants of one tool are two rows, and a row keeps its key when it is granted", () => {
  const ofFind = (...tools: EditedTool[]) => rowsOf(tools).filter(({ title }) => title === "find");
  const [free] = ofFind();
  const [one] = ofFind(crm("find"));
  const twins = ofFind(crm("find"), crm("find", "look", { with: { a: 1 } }));
  expect([free?.tool, one?.tool?.alias, one?.key]).toEqual([undefined, "find", free?.key]);
  expect(twins.map(({ label, line }) => [label, line])).toEqual([
    ["crm/find as find", "Reads"],
    ["crm/find as look", "Reads, as look, Pinned: a"],
  ]);
  expect(new Set(twins.map(({ key }) => key)).size).toBe(2);
});

const groupsOf = (rows: ReturnType<typeof rowsOf>, first: readonly string[], query = "") =>
  rowGroups(rows, first, query).map(({ title, rows }) => [title, ...rows.map(row => row.title)]);

test("what has a fault is in the first group, where it stays once it is corrected or removed", () => {
  const ofCrm = (...tools: EditedTool[]) => rowsOf(tools).filter(({ set }) => set.name === "crm");
  const first = faultMarks(ofCrm(crm("list"), crm("set", "put", text)));
  const groups = [
    ["To correct", "set"],
    ["Reads", "find", "list"],
  ];
  expect(groupsOf(ofCrm(crm("list"), crm("set", "put", text)), first)).toEqual(groups);
  expect(groupsOf(ofCrm(crm("set", "put")), first)).toEqual(groups);
  expect(groupsOf(ofCrm(), first)).toEqual(groups);
  expect(groupsOf(ofCrm(), [])).toEqual([
    ["Reads", "find", "list"],
    ["Writes", "set"],
  ]);
});

test("the tick of a group is for what the filter leaves of it and can be granted", () => {
  const ticks = (query: string, ...tools: EditedTool[]) =>
    rowGroups(rowsOf(tools), [], query).map(({ title, rows }) => {
      const { free, granted, isAll, isSome } = groupTick(rows);
      return [title, free.map(row => row.title), granted.map(row => row.title), isAll, isSome];
    });
  expect(ticks(" FIN ", crm("find"), crm("find", "look"))).toEqual([["Reads", [], ["find", "find"], true, true]]);
  expect(ticks("i", crm("find"))).toEqual([["Reads", ["list"], ["find"], false, true]]);
  // The other one would call itself.
  expect(ticks("e")).toEqual(expect.arrayContaining([["Tasks", ["helper"], [], false, false]]));
});
