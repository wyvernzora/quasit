import { ApiError, describe } from "../../api/client.js";
import { boundBy, connectionNamed, otherUsers } from "../entries.js";
import { removalBody, type WriteSettings } from "../drawer/write.js";
import type { SettingsAnswer } from "../../settings/document.js";
import type { WriteOutcome } from "../../settings/workflows-state.js";
import type { TasksAnswer } from "../../tasks/entries.js";
import type { Loaded } from "../use-reads.js";
import { changedText, unansweredText } from "../../workflows/actions.js";

/** What came of a delete: done, or why not in the words the banner shows after "Delete refused." */
export type RemoveResult = { readonly removed: true } | { readonly refused: string };

/**
 * Delete the connection `name`: write the document read without it, then delete the secret its entry named unless
 * another entry of the stored document names it too. A write the server did not answer counts as done when the
 * document read after it no longer holds the connection. A refusal is told in the server's words.
 * ponytail: two requests, so a secret another window gives a second connection between them is deleted too, and that
 * connection is broken until its secret is typed again; the server deleting a secret in the same settings write that
 * removes its last connection would close the gap.
 */
export async function removeConnection(
  write: WriteSettings,
  deleteSecret: (name: string) => Promise<unknown>,
  answer: SettingsAnswer,
  name: string,
): Promise<RemoveResult> {
  const secret = connectionNamed(answer.settings, name)?.auth?.secret;
  const outcome = await write(removalBody(answer, name));
  const written = documentAfter(outcome, name);
  if ("refused" in written) {
    return written;
  }
  if (secret !== undefined && otherUsers(written.after.settings, name, secret).length === 0) {
    await deleteSecret(secret).catch(() => undefined);
  }
  return { removed: true };
}

/** The document stored after a delete's write, or why the delete was refused. */
function documentAfter(
  outcome: WriteOutcome,
  name: string,
): { readonly after: SettingsAnswer } | { readonly refused: string } {
  if ("answer" in outcome) {
    return { after: outcome.answer };
  }
  if (outcome.error instanceof ApiError) {
    return { refused: refusalText(outcome.error) };
  }
  if (
    outcome.reread &&
    "answer" in outcome.reread &&
    connectionNamed(outcome.reread.answer.settings, name) === undefined
  ) {
    return { after: outcome.reread.answer };
  }
  return { refused: unansweredText(outcome.reread) };
}

/** A refused delete in the server's words: a `409` as a change elsewhere, a `400 invalid` by its message. */
function refusalText(error: ApiError) {
  if (error.status === 409) {
    return changedText;
  }
  return error.code === "invalid" ? error.message : describe(error);
}

/**
 * What Delete offers once asked, by the latest read of the tasks: to wait while it is in flight or before it answered,
 * to read them again when it failed, else the published tasks that bind the connection `name`, none offering the delete.
 */
export function deleteGate(tasks: Loaded<TasksAnswer>, name: string): "reading" | "failed" | readonly string[] {
  if (tasks.busy) {
    return "reading";
  }
  if (tasks.error !== undefined) {
    return "failed";
  }
  return tasks.data === undefined ? "reading" : boundBy(tasks.data.tasks, name);
}
