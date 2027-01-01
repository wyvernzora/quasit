import type { StreamEvidence } from "../../triggers/progress/stream.js";
import type { WorkflowFacts } from "../notices/events.js";
import type { Queryable } from "../queryable.js";

import type { SourceKey } from "./encoded.js";

/** What a workflow that polls comes to under one activation. */
export interface LivePoll {
  /** The tasks that it polls and that it starts, by their IDs. */
  readonly sourceId: string;
  readonly targetId: string;
  /** What the workflow and the two tasks are called in the settings and tasks of that activation. */
  readonly names: Readonly<Record<"workflow" | "source" | "target", string>>;
  /** The digest of all that the two would execute, of their input and of what they may use. */
  readonly binding: string;
  /** What is known of the stream. What could not be proven is undefined. */
  readonly evidence: Omit<StreamEvidence, keyof SourceKey>;
  /** Whether its timer may fire. */
  readonly enabled: boolean;
  readonly overlap: boolean;
}

/**
 * What the workflow comes to under the activation that is live, or nothing if that lets it poll nothing, as without a
 * grant that it needs. It is asked under the lock of the workspace and of the workflow, and while a poll is decided
 * under that of the poll's row. It may lock what grants access, but no stronger than `FOR SHARE`: a local change
 * locks its permission before the poll's row, so the two could wait for each other unless both share that lock. It
 * must neither wait for anything else nor lock any row of a poll.
 */
export type Present = (
  session: Queryable,
  asked: { readonly activationId: string; readonly workflowId: string },
) => Promise<LivePoll | undefined>;

export const streamOf = ({ evidence, sourceId }: LivePoll, workflowId: string): StreamEvidence => ({
  ...evidence,
  workflowId,
  sourceId,
});

/** What is kept of the workflow with the failure of its source or the refusal of its target. */
export const failureFactsOf = ({ names, sourceId, targetId }: LivePoll): WorkflowFacts => ({
  name: names.workflow,
  target: { id: targetId, name: names.target },
  source: { id: sourceId, name: names.source },
});
