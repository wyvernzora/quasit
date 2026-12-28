import { ApiError, describe } from "../../api/client.js";
import type { SettingsAnswer } from "../../settings/document.js";
import type { ReadOutcome } from "../../settings/workflows-state.js";
import { refusedText, unansweredText } from "../../workflows/actions.js";

import { storedAs } from "./conflict.js";
import type { WorkflowDraft } from "./form.js";
import { refusedField } from "./refusal.js";
import type { SaveResult } from "./save.js";

interface Failed {
  readonly answer: SettingsAnswer;
  readonly workflow: WorkflowDraft;
  readonly index: number;
  readonly keys: readonly string[];
}

/** What came of a write that failed: unanswered, refused over a version, or refused under a field or none. */
export function failedResult(
  outcome: { readonly error: unknown; readonly reread?: ReadOutcome },
  failed: Failed,
): SaveResult {
  const { error } = outcome;
  if (!(error instanceof ApiError)) {
    // Unanswered: the store read the settings again, and that read says whether the write was stored.
    const { reread } = outcome;
    if (reread && "answer" in reread) {
      const id = storedAs(reread.answer, failed.workflow);
      return { unanswered: id === undefined ? undefined : { saved: failed.workflow, id } };
    }
    return { refused: unansweredText(reread) };
  }
  if (error.status === 409) {
    return { reread: failed.answer.version };
  }
  if (error.code !== "invalid") {
    return { refused: describe(error) };
  }
  const key = refusedField(error.message, failed.index, failed.keys);
  return key === undefined
    ? { refused: refusedText(error.message) }
    : { errors: { [key]: refusedText(error.message) } };
}
