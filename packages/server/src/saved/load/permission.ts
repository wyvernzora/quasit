import { codes, QuasitError } from "@quasit/core";

import type { SavedRunBody } from "../../durable/frames/saved-run/body.js";
import type { ChangeHost } from "../../durable/changes/make.js";
import { heldRows } from "../../store/saved/operations/authorities.js";
import type { AuthorityKey } from "../../store/saved/operations/generations.js";
import { connectionKey, grantKey } from "../admit/access.js";
import type { Target } from "../link/target.js";

import { allowedTargets } from "./terms.js";

type Held = SavedRunBody["authorities"];

/**
 * What the run was given for one tool: the count of the connection, and that of the grant which held then, of the tool
 * or of all tools. The other grant says nothing of this run. Nothing if it was not given both.
 */
function givenFor({ id, tool }: Extract<Target, { kind: "connection" }>, authorities: Held): Held | undefined {
  const heldAs = (key: AuthorityKey) =>
    authorities.filter(one => one.kind === key.kind && one.subjectId === key.subjectId);
  const connection = heldAs(connectionKey(id));
  const grants = [grantKey(id, tool), grantKey(id, null)].flatMap(heldAs);
  return connection.length > 0 && grants.length > 0 ? [...connection, ...grants] : undefined;
}

/**
 * The `holdPermission` of a run of saved tasks, by the counts in its argument. An access that was withdrawn and given
 * again has another count, and is not the one of the run. A count that is not there cannot be told, and rejects. What
 * the run has of its own server is not by a count, so nothing is locked for that.
 */
export function savedPermission({ selectors, authorities }: SavedRunBody): ChangeHost["holdPermission"] {
  const targetOf = allowedTargets(selectors.tasks);
  return async (db, { caller, binding }) => {
    const target = targetOf(caller.revision, binding.alias);
    if (target?.kind !== "connection") {
      return target !== undefined;
    }
    const given = givenFor(target, authorities);
    if (!given) {
      return false;
    }
    const rows = await heldRows(db, given);
    if (rows.length < given.length) {
      throw new QuasitError(codes.internal, "A count of what a run was given is missing");
    }
    const generations = new Map(given.map(one => [one.subjectId, one.generation]));
    return rows.every(({ subjectId, generation, revoked }) => !revoked && generations.get(subjectId) === generation);
  };
}
