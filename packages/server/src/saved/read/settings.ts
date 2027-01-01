import { isDeepStrictEqual } from "node:util";

import type { RunSelectors } from "../../durable/admission/selectors.js";
import type { Queryable } from "../../store/queryable.js";
import { settingsRow } from "../../store/saved/operations/live.js";
import { decodeSettings, type SavedSettings } from "../activate/settings/form.js";

import { RunRefusal } from "./refusal.js";

/**
 * The settings that a run was admitted by, from the bytes that are stored. The digest in the row can have been changed
 * with the bytes, so it is held to that of the selectors first. They are never encoded to compare them: the first
 * version is of no bytes, and a later form of the same settings has others.
 */
export async function selectedSettings(db: Queryable, selected: RunSelectors["settings"]): Promise<SavedSettings> {
  const { id, digest, bytes } = await settingsRow(db, selected.id);
  if (isDeepStrictEqual({ id, digest }, selected)) {
    try {
      return decodeSettings({ bytes, digest });
    } catch {
      // Refused below: the bytes are not those of the digest.
    }
  }
  throw new RunRefusal("selection_mismatch", "settings");
}
