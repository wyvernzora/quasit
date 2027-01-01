import type { OpenedReview as WireOpened, ReviewView as WireView } from "@quasit/api/internal";

import type { ChangedCase, ChangedTask, ReviewedChanges } from "../../../saved/review/changes.js";
import type { ReviewView } from "../../../saved/review/examine.js";
import type { OpenedReview } from "../../../saved/review/opened.js";
import type { ReviewedWorkflows } from "../../../saved/review/workflows.js";

import { wireRejection } from "./rejection.js";

export const wireOpened = (review: OpenedReview): WireOpened => {
  const { reviewId, operation, snapshotId, draftSeq, targetId, liveId, settingsId, expiresAt } = review;
  return { reviewId, operation, snapshotId, draftSeq, targetId, liveId, settingsId, expiresAt };
};

const taskSide = (side: ChangedTask["before"]) => side && { versionId: side.versionId, name: side.name };

const caseSide = (caseId: string, side: ChangedCase["before"]) =>
  side && { caseId, versionId: side.versionId, taskId: side.taskId, name: side.name };

const wireChanges = ({ tasks, cases, callers, unselected }: ReviewedChanges): WireView["changes"] => ({
  tasks: tasks.map(({ taskId, before, after, fields }) => ({
    taskId,
    before: taskSide(before),
    after: taskSide(after),
    fields: [...fields],
  })),
  cases: cases.map(({ caseId, before, after, fields }) => ({
    caseId,
    before: caseSide(caseId, before),
    after: caseSide(caseId, after),
    fields: [...fields],
  })),
  callers: [...callers],
  unselected: [...unselected],
});

const wireCase = ({ caseId, versionId, outcome, resultId }: ReviewView["cases"][number]) => ({
  ...{ caseId, versionId, resultId },
  outcome: outcome === "unknown" ? ("no_result" as const) : outcome,
});

const wireWorkflows = ({ moves, broken, blocked }: ReviewedWorkflows): WireView["workflows"] => ({
  changed: moves.map(({ workflowId }) => workflowId),
  broken: broken.map(wireRejection),
  blocked: blocked.map(({ workflowId, blockers }) => ({ workflowId, blockers: blockers.map(wireRejection) })),
});

export const wireView = (view: ReviewView): WireView => ({
  review: wireOpened(view.review),
  changes: wireChanges(view.changes),
  cases: view.cases.map(wireCase),
  workflows: wireWorkflows(view.workflows),
  required: view.required.map(({ id, taskId, alias, connection, tool, contract, basis }) => ({
    ...{ itemId: id, taskId, alias, connectionId: connection, tool, contract, basis },
  })),
  acknowledged: [...view.acknowledged],
});
