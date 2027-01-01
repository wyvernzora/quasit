import { isDeepStrictEqual } from "node:util";

import { namespace, type ToolPolicy } from "@quasit/core";

import type { Graph } from "../../durable/admission/graph.js";
import type { RunSelectors, SelectedBinding } from "../../durable/admission/selectors.js";
import { currentTerms, storedTool } from "../../durable/admission/terms.js";
import type { Terms } from "../../durable/frames/kinds.js";
import type { SavedRunBody } from "../../durable/frames/saved-run/body.js";
import type { SavedConnection, SavedSettings } from "../activate/settings/form.js";
import { usedIdentity } from "../admit/access.js";
import { RunRefusal } from "../read/refusal.js";
import type { ServerTool } from "../start/start.js";

type SelectedTasks = RunSelectors["tasks"];

const allowedBindings = (tasks: SelectedTasks): readonly SelectedBinding[] =>
  tasks.flatMap(({ bindings }) => bindings.filter(({ allowed }) => allowed));

/** Refuse a run that may call a tool of the server's own which `tools` do not have as it was. It reads nothing. */
export function refuseOtherTools({ selectors, tools: admitted }: SavedRunBody, tools: readonly ServerTool[]) {
  const own = allowedBindings(selectors.tasks).filter(({ target }) => target.kind === "builtin");
  for (const { target, name } of own) {
    const present = tools.find(({ id }) => id === target.id);
    const stored = admitted.find(({ contract }) => contract.name === name);
    if (!present || !isDeepStrictEqual(storedTool(present.tool), stored)) {
      throw new RunRefusal("other_tool");
    }
  }
}

/** What a binding leads to that the run was admitted to call, by the version of the caller, whatever that is called. */
export function allowedTargets(tasks: SelectedTasks) {
  const bindingsOf = new Map<string, readonly SelectedBinding[]>(
    tasks.map(({ version, bindings }) => [version, bindings]),
  );
  return (version: string, alias: string) =>
    bindingsOf.get(version)?.find(binding => binding.allowed && binding.alias === alias)?.target;
}

/** The connections that the run may ask, by the names that it has for them. */
function usedConnections(tasks: SelectedTasks, { connections }: SavedSettings) {
  const byId = new Map<string, SavedConnection>(connections.map(connection => [connection.id, connection]));
  return new Map(
    allowedBindings(tasks).flatMap(({ target, name }) => {
      const connection = target.kind === "connection" ? byId.get(target.id) : undefined;
      return connection ? [[namespace(name), usedIdentity(connection)] as const] : [];
    }),
  );
}

export interface SavedTerms {
  readonly terms: Terms;
  /** What the run may call, by which each of its calls is decided. */
  readonly policy: ToolPolicy;
}

/**
 * What the run may use, from its argument and the settings that it was admitted by. A connection that it may not ask
 * has no identity. Core takes no run with a binding that is not granted, so the terms of a test grant what it may only
 * have answered. What keeps it from a call of that are its `live` targets and the policy.
 */
export function savedTerms(
  { selectors, tools, test }: SavedRunBody,
  graph: Graph,
  settings: SavedSettings,
): SavedTerms {
  const { tasks } = selectors;
  const targetOf = allowedTargets(tasks);
  const policy: ToolPolicy = ({ revision }, { alias }) => targetOf(revision, alias) !== undefined;
  const used = usedConnections(tasks, settings);
  const connections = { identity: (name: string) => used.get(name) ?? null };
  const host = { tools, policy: test ? () => true : policy, connections };
  return { terms: currentTerms(graph, host, test ? "private" : "server"), policy };
}
