import type { Readiness } from "../draft/check.js";

/** Why the draft keeps a case from running, if it does. */
export const draftWaits: Partial<Record<Readiness, string>> = {
  "draft reading": "Reading the draft.",
  "draft failed": "The draft could not be read.",
  "draft unsaved": "The draft could not be saved.",
  "draft saving": "Saving the draft.",
};
