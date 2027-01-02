import type { SavedTool } from "../../draft/task-values.js";
import type { Linked } from "../../tasks/saved.js";
import { byName, setOf, setText } from "../../tasks/sets.js";

const kinds = ["task", "connection", "builtin", "gone"] as const;

/** What a task may call in one box: the tasks of a set, the tools of a connection, the server's own, or what is gone. */
export interface ToolSet {
  /** Tells it from every other, whatever either is called. */
  readonly key: string;
  readonly kind: (typeof kinds)[number];
  readonly name: string;
  readonly connectionId?: string;
}

const builtInSet: ToolSet = { key: "builtin", kind: "builtin", name: "Built in" };
const goneSet: ToolSet = { key: "gone", kind: "gone", name: "Does not exist" };

const taskSet = (setId: string | null, name: string): ToolSet => ({
  ...{ key: "set:" + (setId ?? ""), kind: "task", name: setText(name) },
});

export const connectionSet = (connectionId: string, name = "Connection " + connectionId): ToolSet => ({
  ...{ key: "connection:" + connectionId, kind: "connection", name, connectionId },
});

/** The set that a target is in. Only a task or a connection that was looked for and is not there is gone. */
export function setOfTarget({ kind, id }: SavedTool["target"], { tasks, connections }: Linked): ToolSet {
  if (kind === "builtin") {
    return builtInSet;
  }
  if (kind === "task") {
    const task = tasks.get(id);
    return task ? taskSet(task.setId, setOf(task.name)) : goneSet;
  }
  const connection = connections?.find(({ connectionId }) => connectionId === id);
  return connections && !connection ? goneSet : connectionSet(id, connection?.name);
}

const defaultKey = taskSet(null, "").key;

const compared = (one: ToolSet, other: ToolSet) =>
  kinds.indexOf(one.kind) - kinds.indexOf(other.kind) ||
  Number(one.key === defaultKey) - Number(other.key === defaultKey) ||
  byName(one.name, other.name);

/** Each set once: those of the tasks by name and the default one last, the connections, the server's own, what is gone. */
export const inOrder = (sets: readonly ToolSet[]) =>
  [...new Map(sets.map(set => [set.key, set])).values()].sort(compared);
