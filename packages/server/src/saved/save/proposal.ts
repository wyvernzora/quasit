import type { Queryable } from "../../store/queryable.js";
import { MissingRecords } from "../../store/saved/draft/contents.js";
import { readMembers, type StoredMembers } from "../../store/saved/draft/members.js";
import { type StampKeys, stampKeys, touchedTexts } from "../../store/saved/draft/stamps.js";
import { draftInserts, type Statement } from "../../store/saved/draft/write.js";
import { readLabels } from "../../store/saved/labels/store.js";
import { activatedPair, settingsRow } from "../../store/saved/operations/live.js";
import { decodeSettings } from "../activate/settings/form.js";
import type { SaveCoverage } from "../check/queue.js";
import type { SaveCommand } from "../commands/accept.js";

import { draftDifference, touchedIdentities } from "./changes.js";
import { saveCoverage } from "./coverage.js";
import { type PreparedSave, prepareSave, type SavePreparation } from "./prepare.js";
import { encodeResult, type SaveResult, saveResult } from "./result.js";
import type { Selection } from "./selection.js";

/** All that a decision sends for a prepared save, so that it computes nothing over the draft while others wait. */
export interface ReadySave {
  readonly state: "ready";
  readonly prepared: PreparedSave;
  readonly guards: StampKeys;
  readonly inserts: readonly Statement[];
  readonly touched: readonly string[];
  readonly coverage: SaveCoverage;
  readonly result: SaveResult;
  readonly resultBytes: Uint8Array;
}

/** What a command comes to on one selection. Only a decision that finds the same selection may believe it. */
export type Proposal =
  | ReadySave
  | Extract<SavePreparation, { readonly state: "conflict" }>
  | { readonly state: "failed"; readonly error: unknown };

async function readySave(
  db: Queryable,
  { request }: SaveCommand,
  stored: StoredMembers,
  prepared: PreparedSave,
): Promise<ReadySave> {
  const changes = draftDifference(stored.draft, prepared.members, prepared.edited);
  const result = saveResult(prepared.isChanged ? prepared.draftId : prepared.base.draftId, changes, prepared);
  return {
    state: "ready",
    prepared,
    guards: stampKeys(prepared.guarded),
    inserts: draftInserts(prepared),
    touched: touchedTexts(
      touchedIdentities(changes),
      request.edits.some(({ op }) => op === "discardDraft"),
    ),
    coverage: prepared.isChanged ? await saveCoverage(db, stored, prepared, changes) : { changed: [], callers: [] },
    result,
    resultBytes: encodeResult(result),
  };
}

/** The sets that the live automations are put in, for a command that deletes one. */
async function automationSets(db: Queryable, { request }: SaveCommand, liveId: string) {
  if (!request.edits.some(({ op }) => op === "deleteSet")) {
    return [];
  }
  const { settingsId } = await activatedPair(db, liveId);
  return decodeSettings(await settingsRow(db, settingsId)).automations.map(({ setId }) => setId);
}

/**
 * Read what is selected and prepare the command on it, outside any decision. A refusal is kept, since a receipt or
 * another selection can make it moot. Rejects with `MissingRecords` for a set that is not whole.
 */
export async function propose(db: Queryable, command: SaveCommand, { heads, context }: Selection): Promise<Proposal> {
  const stored = await readMembers(db, heads, command.request.versions);
  const labels = await readLabels(db);
  const inUse = await automationSets(db, command, heads.liveId);
  try {
    const { draft, live, authored } = stored;
    const preparation = prepareSave(command, { heads, draft, live, authored, context, labels, automationSets: inUse });
    return preparation.state === "conflict" ? preparation : await readySave(db, command, stored, preparation);
  } catch (error) {
    if (error instanceof MissingRecords) {
      throw error;
    }
    return { state: "failed", error };
  }
}
