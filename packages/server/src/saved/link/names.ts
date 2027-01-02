import type { LinkedSet } from "./members.js";
import type { Target } from "./target.js";

/**
 * What the engine calls the target of a link. It is the ID of a task or a connection, which nothing else can have, so
 * that whatever people call these, one name there never leads to two things. Only a tool of the server's own has a
 * name.
 */
export const engineName = (target: Target, builtinName: string) => {
  switch (target.kind) {
    case "task":
      return target.id;
    case "connection":
      return `${target.id}/${target.tool}`;
    case "builtin":
      return builtinName;
  }
};

/** What is there for a link to lead to. */
export type Linkable = Pick<LinkedSet, "builtins" | "connections"> & { readonly tasks: LinkedSet["connections"] };

/** What the engine calls each target that is in the set, and nothing for any other. */
export function engineNamesIn({ tasks, builtins, connections }: Linkable) {
  const names = {
    task: new Map(tasks.map(({ id }) => [id, ""])),
    builtin: new Map(builtins.map(({ id, name }) => [id, name])),
    connection: new Map(connections.map(({ id }) => [id, ""])),
  };
  return (target: Target) => {
    const name = names[target.kind].get(target.id);
    return name === undefined ? undefined : engineName(target, name);
  };
}
