import type { Secrets } from "@quasit/connections";
import type { SecretStore } from "@quasit/core";

import { secretKeeper } from "../../secrets/keeper.js";
import type { PostgresStores } from "../../store/open/postgres.js";
import type { Queryable } from "../../store/queryable.js";
import { lockHeads } from "../../store/saved/draft/heads.js";
import { activatedPair, heldSecrets, settingsRow } from "../../store/saved/operations/live.js";
import { gateIds } from "../activate/decide/gates.js";
import { accessFault } from "../activate/effect/access.js";
import { decodeSettings, type SavedSettings } from "../activate/settings/form.js";

import type { Target } from "./gates.js";

/** What the live settings are read with. */
export interface LiveReads {
  readonly decide: PostgresStores["decide"];
  /** The secrets that `session` sees in its transaction. */
  readonly secretsOf: (session: Queryable) => SecretStore;
}

export interface LiveSettings {
  readonly settings: SavedSettings;
  /** The names of the secrets that have a value. */
  readonly held: ReadonlySet<string>;
  readonly secrets: Secrets;
}

/** What is live, with the credentials that the store has beside it. Only the server that holds the lock gets it. */
export async function readLive({ decide, secretsOf }: LiveReads): Promise<LiveSettings> {
  const { stored, ...live } = await decide(async ({ db }) => {
    const { liveId } = await lockHeads(db);
    const { settingsId } = await activatedPair(db, liveId);
    const { lookup: secrets } = await secretKeeper(secretsOf(db));
    return { stored: await settingsRow(db, settingsId), held: new Set(await heldSecrets(db)), secrets };
  });
  return { ...live, settings: decodeSettings(stored) };
}

/** The gates of all that is live, with whether there is anything to install. */
export const liveGates = ({ settings, held }: LiveSettings): ReadonlyMap<string, Target> =>
  new Map<string, Target>([
    ...settings.connections.map(
      one => [gateIds.connection(one.id), accessFault(one, held) ? "missing" : "present"] as const,
    ),
    ...settings.workflows.map(({ id }) => [gateIds.workflow(id), "present"] as const),
    [gateIds.server, "present"],
  ]);
