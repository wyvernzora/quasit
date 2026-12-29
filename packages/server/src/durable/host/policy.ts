import type { ToolPolicy } from "@quasit/core";

import { writingTools } from "../../engine/tools/writers.js";
import type { Grant } from "../frames/kinds.js";

const keyOf = (revision: string, alias: string) => JSON.stringify([revision, alias]);

/**
 * Answers for each binding what was decided for exactly that one, whatever the policy says now. A binding that none of
 * `grants` is of is not granted, and nor is a tool that writes.
 */
export function recordedPolicy(grants: readonly Grant[]): ToolPolicy {
  const decided = new Map(grants.map(grant => [keyOf(grant.callerRevision, grant.alias), grant]));
  return (caller, { alias, target }, { kind, contract }) => {
    if (kind === "host" && writingTools.has(contract.name)) {
      return false;
    }
    const grant = decided.get(keyOf(caller.revision, alias));
    return grant?.target === target && grant.allowed;
  };
}
