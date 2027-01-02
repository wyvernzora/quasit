import { createHash } from "node:crypto";

import type { ObjectId } from "../../../src/saved/identity/ids.js";
import type { Named } from "../../../src/saved/link/members.js";
import type { Target } from "../../../src/saved/link/target.js";

/** What else than a task a name can lead to. */
export interface Installed {
  readonly builtins: readonly Named[];
  readonly connections: readonly Named[];
}

function uuidOf(text: string) {
  const hex = createHash("sha256").update(text).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
}

const taskNames = new Map<string, string>();

/** Always the same for one name, so that a test can link to a task by the name that it was created with. */
export function taskIdOf(name: string) {
  const id = uuidOf(name) as ObjectId;
  taskNames.set(id, name);
  return id;
}

/** The name that the task was created with, its set included. */
export const nameOfTask = (id: string) => taskNames.get(id) ?? id;

export const setIdOf = (set: string) => uuidOf("set " + set);

/** The name and the set of `<set>/<name>`, or of `<name>` in the default set. */
export function labelNamed(shown: string) {
  const [name = "", set] = shown.split("/").reverse();
  return { name, setId: set === undefined ? null : setIdOf(set) };
}

/** Edits that create the sets of these names which are not among `known`. */
const createSets = (names: readonly string[], known: ReadonlySet<string>) =>
  [...new Set(names.flatMap(name => (name.includes("/") ? [name.slice(0, name.indexOf("/"))] : [])))]
    .filter(set => !known.has(setIdOf(set)))
    .map(set => ({ op: "createSet", setId: setIdOf(set), name: set }));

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
 * case, and a task that is created has no ID and a name with its set. Of the sets, those in `known` are there.
 */
export function byIds(
  edits: readonly unknown[],
  installed: Installed = { builtins: [], connections: [] },
  known: ReadonlySet<string> = new Set(),
): readonly object[] {
  const linked = ({ select, ...one }: Linked) =>
    select === undefined ? one : { ...one, target: targetNamed(select, installed) };
  const written = (edits as readonly Written[]).map(({ taskName, tools, fixtures, ...edit }) => ({
    ...(edit.op === "createTask" && { taskId: taskIdOf(edit.name ?? "") }),
    ...(taskName !== undefined && { taskId: taskIdOf(taskName) }),
    ...edit,
    ...(edit.op === "createTask" && edit.name?.includes("/") && labelNamed(edit.name)),
    ...(tools && { tools: tools.map(linked) }),
    ...(fixtures && { fixtures: fixtures.map(linked) }),
  }));
  const created = (edits as readonly Written[]).flatMap(({ op, name = "" }) => (op === "createTask" ? [name] : []));
  return [...written, ...createSets(created, known)];
}
