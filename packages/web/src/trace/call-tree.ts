import type { CallFinished, CallStarted, ConversationMessage, RunOutcome } from "@quasit/api";
import type { SavedTarget } from "@quasit/api/internal";

/** One call of a run with the calls it made, in the order they started, and what its start and its finish recorded. */
export interface Call
  extends
    Pick<CallStarted, "name" | "driver" | "input">,
    Pick<CallFinished, "output" | "error" | "errorText" | "usage"> {
  id: string;
  /** Exactly what was called. */
  target?: SavedTarget;
  /** Whether the target is a task, which its driver tells. */
  task: boolean;
  /** `running` until it finishes, `unfinished` when the run is no longer running and the call never finished. */
  status: RunOutcome | "running" | "unfinished";
  startedAt: number;
  durationMs?: number;
  messages: ConversationMessage[];
  /** The model was asked, and what it was told may not be shown. */
  hidesConversation?: true;
  /** Something of the call is missing or does not agree with the rest. */
  incomplete?: true;
  /** The call may have changed something outside of the run, though no result says so. */
  uncertainEffect?: true;
  retries: string[];
  children: Call[];
}
