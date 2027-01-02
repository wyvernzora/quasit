import { onTestFinished } from "vitest";

import { openSealedReads } from "../../../dist/durable/history/read-pool.js";
import type { RunSources } from "../../../dist/durable/history/summary/facts.js";
import { type ConversationRule, runTreeReader } from "../../../dist/durable/history/tree/read.js";
import { postgresInterruptionStore } from "../../../dist/store/interruptions/store.js";
import { databaseUrl, openPool } from "../store/database.js";

import { builtRing } from "./built-ring.ts";

export const everything = {
  mayRead: () => Promise.resolve(true),
  disclosure: { conversation: true, payloads: true },
};

/** What reads the trees of the runs of a database, by sessions of its own. */
export const treesOf = (database: string, rule?: ConversationRule, replaced?: Partial<RunSources>) =>
  treesAt(databaseUrl(database), rule, replaced);

/** As `treesOf`, where a URL leads. */
export async function treesAt(url: string, rule?: ConversationRule, replaced: Partial<RunSources> = {}) {
  const sessions = await openSealedReads({ url });
  onTestFinished(() => sessions.close());
  const db = openPool(url);
  onTestFinished(() => db.end());
  return runTreeReader({
    ...{ sessions, keys: builtRing, library: sessions, db, interruptions: postgresInterruptionStore(db) },
    skips: { readMany: () => Promise.resolve(new Map()) },
    rule: rule ?? { atAdmission: true, now: () => true },
    ...replaced,
  });
}
