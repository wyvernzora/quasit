import type { AutomationMove } from "../../../store/saved/operations/generations.js";
import type { Target } from "../../install/gates.js";
import { accessFault } from "../effect/access.js";
import { sameConnection, sameServer } from "../settings/form.js";

import type { Change } from "./rule.js";

/** What the resource gates know each thing by that the settings decide. */
export const gateIds = {
  /** Every use of the connection, by a run, a poll or whoever asks for its tools. */
  connection: (id: string) => `connection ${id}`,
  /** Every start and every poll of the automation. */
  automation: (id: string) => `automation ${id}`,
  /** Every admission, which goes by the rules for all runs. */
  server: "server",
} as const;

/** Whether all that an open connection was made from is as it was, but for the value of its secret. */
function isUnchanged({ before, after }: Change, id: string) {
  const was = before.connections.get(id);
  const is = after.connections.get(id);
  return was && is && sameConnection(was, is) && accessFault(was, before.held) === accessFault(is, after.held);
}

function affectedConnections(change: Change): (readonly [string, Target])[] {
  const { before, after, applied } = change;
  const ids = [...new Set([...before.connections.keys(), ...after.connections.keys()])];
  return ids.flatMap(id => {
    const connection = after.connections.get(id);
    const isRenewed = connection?.auth ? applied.set.has(connection.auth.secret) : false;
    if (!isRenewed && isUnchanged(change, id)) {
      return [];
    }
    const isUsable = connection !== undefined && accessFault(connection, after.held) === undefined;
    return [[gateIds.connection(id), isUsable ? "present" : "missing"] as const];
  });
}

/**
 * The gates of the automations that move. One that is there has something to install even where it cannot start:
 * whether it can is another thing once its task is prepared again, which nothing here tells. Whoever admits a run looks
 * at that.
 */
export const automationGates = (moves: readonly AutomationMove[]): (readonly [string, Target])[] =>
  moves.map(({ automationId, retired }) => [gateIds.automation(automationId), retired ? "missing" : "present"]);

/**
 * What has to be closed until the change is installed, with whether there is anything to install. What is left out goes
 * on as it was.
 */
export function affectedGates(change: Change): ReadonlyMap<string, Target> {
  const affected = new Map([...affectedConnections(change), ...automationGates(change.judgement.moves)]);
  const { before, after } = change;
  if (!sameServer(before.settings.server, after.settings.server)) {
    affected.set(gateIds.server, "present");
  }
  return affected;
}
