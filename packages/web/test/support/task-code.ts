import type { SavedTask, ToolList } from "@quasit/api/internal";

import { callPaths, type Root } from "../../src/task/test-panel/call-paths.js";
import type { Known } from "../../src/task/may-call/grants.js";
import { entryOf, type Linked } from "../../src/tasks/saved.js";

import { savedTask } from "./saved-draft.js";

type Target = SavedTask["tools"][number]["target"];

const builtins = ["kv/get", "kv/set"];

/** The target of a name: a tool of the server's own or of the connection `crm`, or else the task of the name. */
export function targetOf(name: string): Target {
  if (builtins.includes(name)) {
    return { kind: "builtin", id: "own " + name };
  }
  const [connection, tool = ""] = name.split("/");
  return connection === "crm" ? { kind: "connection", id: "crm-id", tool } : { kind: "task", id: "id of " + name };
}

/** What the modes and the answers of a target are held by. */
export const idOf = (name: string) => {
  const target = targetOf(name);
  return JSON.stringify([target.kind, target.id, "tool" in target ? target.tool : null]);
};

/** A map by target, from one by name. */
export const byTarget = <Value>(entries: Readonly<Record<string, Value>>): ReadonlyMap<string, Value> =>
  new Map(Object.entries(entries).map(([name, value]) => [idOf(name), value]));

/** A task that may call what has these names, whose ID and version are made of its name. */
export const entry = (name: string, driver: SavedTask["driver"], targets: readonly string[]) =>
  savedTask({
    ...{ taskId: "id of " + name, name, driver, options: '{"model":"lab/small"}' },
    tools: targets.map((target, index) => ({
      alias: "a" + String(index),
      target: targetOf(target),
    })),
  });

// A small helpdesk: triage calls a prompt task, a task that calls the same prompt task, two built-in tools and a
// connection's tool; escalate also calls into a pair of tasks that call each other.
const tasks = [
  entry("helpdesk/classify", "inference", []),
  entry("helpdesk/route", "typescript", ["helpdesk/classify"]),
  entry("helpdesk/triage", "typescript", [
    ...["helpdesk/classify", "helpdesk/route", "kv/get", "kv/set"],
    ...["crm/update_contact", "crm/update_contact", "crm/find_contact"],
  ]),
  entry("helpdesk/escalate", "typescript", ["helpdesk/route", "loops/ping"]),
  entry("loops/ping", "typescript", ["loops/pong"]),
  entry("loops/pong", "typescript", ["loops/ping"]),
];

const tool = (name: string) => ({
  ...{ name, description: "", input: {}, output: {} },
  readOnly: name === "kv/get" || name === "find_contact",
});

export const tools: ToolList = {
  builtins: builtins.map(name => ({ id: "own " + name, ...tool(name) })),
  connections: [{ connectionId: "crm-id", state: "listed", tools: [tool("find_contact"), tool("update_contact")] }],
};

/** What the links of a draft with these tasks lead to. */
export const linkedTo = (draft: readonly SavedTask[]): Linked => ({
  tasks: new Map(draft.map(task => [task.taskId, task])),
  connections: [{ connectionId: "crm-id", name: "crm" }] as unknown as Linked["connections"],
  builtins: builtins.map(name => ({ id: "own " + name, name })),
});

/** What is known where the draft has these tasks. */
export function knownOf(draft: readonly SavedTask[], given: Partial<Known> = {}): Known {
  const linked = linkedTo(draft);
  return { linked, entries: draft.map(task => entryOf(task, linked)), tools, unbuilt: [], ...given };
}

export const task = (name: string, draft = tasks): SavedTask => {
  const found = draft.find(each => each.name === name);
  if (!found) {
    throw new Error("No task " + name);
  }
  return found;
};

/** The small helpdesk, with what its links lead to. */
export const helpdesk = linkedTo(tasks);

/** The rows of a task's tree. */
export const rowsOf = (name: string, known = knownOf(tasks), root: Root = task(name)) => callPaths(root, known).rows;

/** The rows of a task that calls a task, which calls a prompt task. */
const chain = [
  entry("chain/root", "typescript", ["chain/mid"]),
  entry("chain/mid", "typescript", ["chain/leaf"]),
  entry("chain/leaf", "inference", []),
];
export const chainRows = rowsOf("chain/root", knownOf(chain), task("chain/root", chain));
