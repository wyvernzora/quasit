import { createHash } from "node:crypto";

import type { CheckEvidence, OutstandingEdge } from "../check/run/evidence.js";

/** Something that nobody could find out, and that is accepted by its ID where an actor has to. */
export interface AssumedItem extends OutstandingEdge {
  readonly id: string;
}

/** The ID is of all that the item says, so to accept one is to accept nothing that reads otherwise. */
export const assumedItems = ({ outstanding }: CheckEvidence): AssumedItem[] =>
  outstanding.map(edge => {
    const { taskId, alias, connection, tool, contract, basis } = edge;
    const text = JSON.stringify(["quasit review item 1", taskId, alias, connection, tool, contract, basis]);
    return { ...edge, id: createHash("sha256").update(text).digest("hex") };
  });

/** The connections of which both checks went by the same. */
export function sameConnections(one: CheckEvidence, other: CheckEvidence, field: "destination" | "contracts") {
  const others = new Map(other.context.connections.map(connection => [connection.id, connection[field]]));
  const same = one.context.connections.filter(connection => others.get(connection.id) === connection[field]);
  return new Set(same.map(({ id }) => id));
}

/** What of the assumed has to be accepted: all but what is live already and rests on the same by the evidence of that. */
export function requiredItems(evidence: CheckEvidence, live: CheckEvidence | undefined): AssumedItem[] {
  if (!live) {
    return assumedItems(evidence);
  }
  const versions = new Map(live.subject.tasks.map(({ id, version }) => [id, version]));
  const unchangedTasks = evidence.subject.tasks.filter(({ id, version }) => versions.get(id) === version);
  const unchanged = new Set(unchangedTasks.map(({ id }) => id));
  const unmoved = sameConnections(evidence, live, "destination");
  const sameContracts = sameConnections(evidence, live, "contracts");
  const unasked = new Set(live.outstanding.map(({ connection }) => connection));
  const assumed = new Set(assumedItems(live).map(({ id }) => id));
  const isLive = ({ id, taskId, connection }: AssumedItem) =>
    unchanged.has(taskId) &&
    unmoved.has(connection) &&
    (assumed.has(id) || (!unasked.has(connection) && sameContracts.has(connection)));
  return assumedItems(evidence).filter(item => !isLive(item));
}
