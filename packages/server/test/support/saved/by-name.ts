import { createHash } from "node:crypto";

import type { ObjectId } from "../../../src/saved/identity/ids.js";
import type { Named } from "../../../src/saved/link/members.js";
import type { Target } from "../../../src/saved/link/target.js";

/** What else than a task a name can lead to. */
export interface Installed {
  readonly builtins: readonly Named[];
  readonly connections: readonly Named[];
}

/** Always the same for one name, so that a test can link to a task by the name that it was created with. */
export function taskIdOf(name: string) {
  const hex = createHash("sha256").update(name).digest("hex");
  const parts = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)];
  return parts.join("-") as ObjectId;
}

function targetNamed(name: string, { builtins, connections }: Installed): Target {
  const builtin = builtins.find(one => one.name === name);
  if (builtin) {
    return { kind: "builtin", id: builtin.id };
  }
  const connection = connections.find(one => name.startsWith(one.name + "/"));
  return connection
    ? { kind: "connection", id: connection.id, tool: name.slice(connection.name.length + 1) }
    : { kind: "task", id: taskIdOf(name) };
}

type Linked = { readonly select?: string } & object;
type Written = {
  readonly op?: string;
  readonly name?: string;
  readonly taskName?: string;
  readonly tools?: readonly Linked[];
  readonly fixtures?: readonly Linked[];
} & object;

/**
 * Edits as they are sent, of edits in which `select` of a tool or an answer names its target, `taskName` the owner of a
 * case, and a task that is created has no ID.
 */
export function byIds(
  edits: readonly unknown[],
  installed: Installed = { builtins: [], connections: [] },
): readonly object[] {
  const linked = ({ select, ...one }: Linked) =>
    select === undefined ? one : { ...one, target: targetNamed(select, installed) };
  return (edits as readonly Written[]).map(({ taskName, tools, fixtures, ...edit }) => ({
    ...(edit.op === "createTask" && { taskId: taskIdOf(edit.name ?? "") }),
    ...(taskName !== undefined && { taskId: taskIdOf(taskName) }),
    ...edit,
    ...(tools && { tools: tools.map(linked) }),
    ...(fixtures && { fixtures: fixtures.map(linked) }),
  }));
}
