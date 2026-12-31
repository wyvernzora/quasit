import { namespace, type TaskManifest, type ToolBinding } from "@quasit/core";

import { localTools } from "../../engine/tools/local.js";
import { privateToolNames } from "../../engine/tools/private/state.js";
import type { Terms } from "../frames/kinds.js";

import { type Graph, type Tasks, unsupported } from "./graph.js";

/**
 * Refuse a test run one of whose bindings does not lead to exactly one of these: a task, one of the host's own tools
 * that has a private state, or a tool of another source. A plan could answer it all the same, and hide that a real run
 * fails on it. `hosts` are the host's own tools that the run binds.
 */
export function refuseUntestable({ reached, tasks }: Graph, hosts: Terms["hosts"]) {
  const own = new Set(hosts.map(({ contract }) => contract.name));
  const ownNamespaces = new Set(Array.from([...own, ...localTools.keys()], namespace));
  for (const { manifest } of reached) {
    for (const binding of manifest.tools ?? []) {
      const fault = faultOf(binding, { tasks, own, ownNamespaces });
      if (fault) {
        throw refusal(manifest, binding, fault);
      }
    }
  }
}

interface Known {
  readonly tasks: Tasks;
  readonly own: ReadonlySet<string>;
  readonly ownNamespaces: ReadonlySet<string | undefined>;
}

function faultOf({ target }: ToolBinding, { tasks, own, ownNamespaces }: Known) {
  if (own.has(target)) {
    if (tasks.has(target)) {
      return "both a task and a tool have that name";
    }
    return privateToolNames.has(target) ? undefined : "that tool has no private state";
  }
  if (tasks.has(target)) {
    return undefined;
  }
  const name = namespace(target);
  return name === undefined || ownNamespaces.has(name) ? "no task and no tool has that name" : undefined;
}

const refusal = ({ name }: TaskManifest, { target }: ToolBinding, fault: string) =>
  unsupported(`Task ${name} uses ${target}, which a durable test run cannot: ${fault}`);
