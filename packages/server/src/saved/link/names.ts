import { codes, namespace, QuasitError } from "@quasit/core";

import type { Named, ProposedSet, ProposedTask } from "./members.js";
import type { Link, Target } from "./target.js";

function refuseRepeated(what: string, values: readonly string[]) {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      throw new QuasitError(codes.invalid, `Duplicate ${what}: ${value}`);
    }
    seen.add(value);
  }
}

/** One of a linked set too: what comes from storage is not held to the types. */
function refuseRetainedAndSelected({ name, tools }: ProposedTask) {
  const ambiguous = tools.find(({ link }) => "target" in link && "select" in link);
  if (ambiguous) {
    throw new QuasitError(codes.invalid, `A link is both retained and selected: ${ambiguous.alias} of ${name}`);
  }
}

function refuseAmbiguous({ tasks, builtins, connections }: ProposedSet) {
  refuseRepeated("ID", idsOf([...tasks, ...builtins, ...connections]));
  refuseRepeated(
    "version ID",
    tasks.map(({ version }) => version),
  );
  const tools = namesOf([...tasks, ...builtins]);
  refuseRepeated("tool name", tools);
  refuseRepeated("connection name", namesOf(connections));
  tasks.forEach(refuseRetainedAndSelected);
  const taken = new Set(tools.map(namespace));
  const ambiguous = connections.find(({ name }) => taken.has(name));
  if (ambiguous) {
    throw new QuasitError(codes.invalid, "Tools of others are named inside the connection: " + ambiguous.name);
  }
}

const idsOf = (members: readonly Named[]) => members.map(({ id }) => id);
const namesOf = (members: readonly Named[]) => members.map(({ name }) => name);
const nameById = (members: readonly Named[]) => new Map(members.map(({ id, name }) => [id, name]));

/** The names of one set, read both ways. Refuses a set in which an identity or a name is not of one thing alone. */
export function setNames(set: ProposedSet) {
  refuseAmbiguous(set);
  const { tasks, builtins, connections } = set;
  const names = { task: nameById(tasks), builtin: nameById(builtins), connection: nameById(connections) };
  const targets = new Map<string, Target>([
    ...tasks.map(({ id, name }) => [name, { kind: "task", id }] as const),
    ...builtins.map(({ id, name }) => [name, { kind: "builtin", id }] as const),
  ]);
  const connectionIds = new Map(connections.map(({ id, name }) => [name, id]));

  /** Whether a connection has the tool is not known here: only its server can tell. */
  function connectionTarget(name: string): Link["target"] {
    const source = namespace(name);
    const id = source === undefined ? undefined : connectionIds.get(source);
    if (source === undefined || id === undefined) {
      return { kind: "unresolved" };
    }
    return { kind: "connection", id, tool: name.slice(source.length + 1) };
  }

  return {
    targetOf: (name: string) => targets.get(name) ?? connectionTarget(name),
    /** Nothing for a target that is not in the set, whatever has its name now. */
    nameOf: (target: Target) => {
      const name = names[target.kind].get(target.id);
      return target.kind === "connection" && name !== undefined ? `${name}/${target.tool}` : name;
    },
  };
}
