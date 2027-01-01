import type { Operating } from "../../saved/activate/selection.js";
import { decodeSettings } from "../../saved/activate/settings/form.js";
import type { CheckRules } from "../../saved/check/rules.js";
import type { Queryable } from "../../store/queryable.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import { activatedPair, secretChanges, settingsRow } from "../../store/saved/operations/live.js";

import type { InstalledContracts } from "./contracts.js";
import { ownTools, ownToolsGeneration } from "./tools.js";

/**
 * What only another release changes. Count `policy` up with each change of what `toolPolicy` answers, and `permissions`
 * with each of what the one local user may do. What a connection may be used for is in the settings.
 */
const ofRelease = { policy: "1", permissions: "1", builtins: ownToolsGeneration };

export const builtins = ownTools.map(({ id, tool }) => ({ id, name: tool.contract.name }));

/** What is stored as the live settings, in the transaction or at the moment of `session`. */
export async function liveSettings(session: Queryable) {
  const { settingsId } = await activatedPair(session, (await readHeads(session)).liveId);
  const { id, digest, bytes } = await settingsRow(session, settingsId);
  return { id, digest, settings: decodeSettings({ bytes, digest }) };
}

/** What tasks are checked in under any settings, and under those that are live. */
export function contextsOf(contracts: Pick<InstalledContracts, "generationOf">) {
  const under: Operating["contextOf"] = async (session, { connections }) => ({
    generations: { ...ofRelease, credentials: await secretChanges(session) },
    builtins,
    connections: connections.map(connection => ({
      ...{ id: connection.id, name: connection.name, destination: connection.address },
      contracts: contracts.generationOf(connection),
    })),
  });
  const ofLive: CheckRules["contextOf"] = async session => {
    const { settings, ...stored } = await liveSettings(session);
    return { ...(await under(session, settings)), settings: stored };
  };
  return { under, ofLive };
}
