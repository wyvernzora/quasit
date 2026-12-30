import { namespace, type ToolPolicy } from "@quasit/core";

import { toolPolicy } from "../../engine/tools/policy.js";
import { writingTools } from "../../engine/tools/writers.js";
import type { Grant, Unavailable } from "../frames/kinds.js";

const keyOf = (revision: string, alias: string) => JSON.stringify([revision, alias]);

/**
 * Answers for each binding what was decided for exactly that one, whatever the policy says now. A binding that none of
 * `grants` is of is not granted, and nor is a tool that writes.
 *
 * Of a source in `lost` nothing was decided, since nothing was known of its tools. Core binds one of them only in a test
 * run in which nothing can run it, so that the plan can answer or refuse its calls. The server's fixed rule for what a
 * binding must pin is all that such a stand-in has to meet.
 */
export function recordedPolicy(grants: readonly Grant[], lost: readonly Unavailable[] = []): ToolPolicy {
  const decided = new Map(grants.map(grant => [keyOf(grant.callerRevision, grant.alias), grant]));
  const lostNames = new Set(lost.map(({ name }) => name));
  return (caller, binding, target) => {
    const { alias, target: name } = binding;
    if (target.kind === "host" && writingTools.has(target.contract.name)) {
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
