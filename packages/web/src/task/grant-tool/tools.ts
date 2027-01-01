import { listTools, type ToolList } from "@quasit/api/internal";

import { describe, via } from "../../api/client.js";
import type { SavedTool } from "../../draft/task-values.js";
import { createStore, type Read } from "../../saved/store.js";
import type { Linked } from "../../tasks/saved.js";

const { store, set } = createStore<Read<ToolList>>({});

/** The tools that the server and its connections have, as they were when a picker opened last. */
export const toolList = store;

/** Read them, which asks every connection. */
export async function readTools() {
  try {
    set({ value: await listTools({ via }) });
  } catch (error) {
    set({ ...store.snapshot(), error: describe(error) });
  }
}

/** A tool by the name that a task is granted it under, and what that leads to. */
export interface NamedTool {
  readonly tool: ToolList["connections"][number]["tools"][number];
  readonly name: string;
  readonly target: SavedTool["link"]["target"];
}

/** The tools of the server's own, then those of each connection under the name that this has now. */
export function namedTools({ builtins, connections }: ToolList, linked: Linked): readonly NamedTool[] {
  const own = builtins.map((tool): NamedTool => ({ tool, name: tool.name, target: { kind: "builtin", id: tool.id } }));
  const others = (linked.connections ?? []).flatMap(({ connectionId: id, name }) =>
    (connections.find(({ connectionId }) => connectionId === id)?.tools ?? []).map((tool): NamedTool => ({
      ...{ tool, name: name + "/" + tool.name, target: { kind: "connection", id, tool: tool.name } },
    })),
  );
  return [...own, ...others];
}

/** The names of the connections that could not be asked for their tools. */
export function silentConnections(list: ToolList, linked: Linked) {
  const asked = new Set(list.connections.filter(({ state }) => state === "listed").map(each => each.connectionId));
  return (linked.connections ?? []).filter(({ connectionId }) => !asked.has(connectionId)).map(({ name }) => name);
}
