import { namespace, type ToolPolicy } from "@quasit/core";

import { toolPolicy } from "../../engine/tools/policy.js";
import { localTools } from "../../engine/tools/local.js";
import { type LocalUse, usableEffect } from "../admission/graph.js";
import type { Grant, Unavailable } from "../frames/kinds.js";

const keyOf = (revision: string, alias: string) => JSON.stringify([revision, alias]);

interface Recorded {
  readonly grants: readonly Grant[];
  readonly hosts: readonly string[];
  readonly lost?: readonly Unavailable[];
}

/**
 * Answers for each binding what was decided for exactly that one, whatever the policy says now. A binding that none of
 * `grants` is of is not granted, and nor is a tool of the server's own that the run may not use. `hosts` names those
 * that the run binds. Nothing else may have the name of one that changes something.
 *
 * Of a source in `lost` nothing was decided, since nothing was known of its tools. Core binds one of them only in a test
 * run in which nothing can run it, so that the plan can answer or refuse its calls. The server's fixed rule for what a
 * binding must pin is all that such a stand-in has to meet.
 */
export function recordedPolicy({ grants, hosts, lost = [] }: Recorded, use: LocalUse): ToolPolicy {
  const { registered = localTools } = use;
  const decided = new Map(grants.map(grant => [keyOf(grant.callerRevision, grant.alias), grant]));
  const lostNames = new Set(lost.map(({ name }) => name));
  return (caller, binding, target) => {
    const { alias, target: name } = binding;
    const isUnusable = hosts.includes(name) ? !usableEffect(name, use) : registered.get(name) === "change";
    if (target.kind === "host" && isUnusable) {
      return false;
    }
    const grant = decided.get(keyOf(caller.revision, alias));
    if (grant) {
      return grant.target === name && grant.allowed;
    }
    const isLost = target.kind === "host" && lostNames.has(namespace(name) ?? "");
    return isLost && toolPolicy(caller, binding, target);
  };
}
