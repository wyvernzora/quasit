import type { RunSelectors } from "../../durable/admission/selectors.js";
import type { Queryable } from "../../store/queryable.js";

import { refusalIn } from "./refusal.js";
import { selectedSettings } from "./settings.js";

/**
 * Whether a run of saved tasks that is no test was admitted with its conversation to be shown, and that of its nested
 * calls. If the settings that it was admitted by are gone or are others now, it was not. Rejects if they cannot be read.
 */
export async function admittedToShowConversation(db: Queryable, settings: RunSelectors["settings"]): Promise<boolean> {
  try {
    return (await selectedSettings(db, settings)).server.captureConversation;
  } catch (error) {
    if (refusalIn(error)) {
      return false;
    }
    throw error;
  }
}
