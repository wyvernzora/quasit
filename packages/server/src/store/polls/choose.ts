import { type Chosen, type Confirmation, chooseProgress } from "../../triggers/progress/choice.js";
import type { Progress } from "../../triggers/progress/stream.js";
import type { Queryable } from "../queryable.js";
import { lockHeads } from "../saved/draft/heads.js";
import { lockGuard } from "../saved/operations/guard.js";
import { databaseNow } from "../saved/operations/live.js";

import { readCursor, rebindCursor } from "./cursor.js";
import { type Present, streamOf } from "./live.js";

/** Progress without its cursor, so that it can be kept where anybody who may operate reads it. */
type Binding = Omit<Progress, "cursor">;

export type CursorChange =
  | Extract<Chosen, { kind: "refused" }>
  | {
      readonly kind: "chosen";
      readonly before: Binding;
      readonly after: Binding;
      readonly activationId: string;
      readonly at: number;
    };

const bindingOf = ({ stream, revision }: Progress): Binding => ({ stream, revision });

/**
 * Bind the cursor of the automation's source to the stream that is live, and keep it or clear it, as an operator chose
 * who saw both streams and the revision. A choice made about anything else than what is there now, or about a source
 * that the next poll reads on without a choice, is refused and writes nothing. Every other raises the revision, so that
 * no choice made before it and no poll under way goes on from it.
 *
 * Who chose is not stored. The caller stores the answer, in the receipt of the command.
 */
export async function chooseCursor(
  session: Queryable,
  { automationId, confirmation }: { readonly automationId: string; readonly confirmation: Confirmation },
  present: Present,
): Promise<CursorChange> {
  const { liveId: activationId } = await lockHeads(session);
  const guard = await lockGuard(session, automationId);
  const live = guard && (await present(session, { activationId, automationId }));
  const key = live && { automationId, sourceId: live.sourceId };
  const before = key && (await readCursor(session, key));
  if (!before) {
    return { kind: "refused", reason: "stale" };
  }
  const now = { live: activationId, actionGeneration: BigInt(guard.action), progress: before };
  const chosen = chooseProgress(confirmation, { ...now, currentStream: streamOf(live, automationId) });
  if (chosen.kind === "refused") {
    return chosen;
  }
  const { progress: after } = chosen;
  await rebindCursor(session, key, after, activationId);
  const at = await databaseNow(session);
  return { kind: "chosen", before: bindingOf(before), after: bindingOf(after), activationId, at };
}
