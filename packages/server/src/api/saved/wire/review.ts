import type { OpenedReview as WireOpened, ReviewView as WireView } from "@quasit/api/internal";

import type { ChangedCase, ReviewedChanges } from "../../../saved/review/changes.js";
import type { ReviewView } from "../../../saved/review/examine.js";
import type { OpenedReview } from "../../../saved/review/opened.js";
import type { ReviewedAutomations } from "../../../saved/review/automations.js";

import { wireRejection } from "./rejection.js";

export const wireOpened = (review: OpenedReview): WireOpened => {
  const { reviewId, operation, snapshotId, draftSeq, targetId, liveId, settingsId, expiresAt } = review;
  return { reviewId, operation, snapshotId, draftSeq, targetId, liveId, settingsId, expiresAt };
};

const caseSide = (caseId: string, side: ChangedCase["before"]) =>
  side && { caseId, versionId: side.versionId, taskId: side.taskId, name: side.name };

const wireChanges = ({ tasks, cases, callers, unselected, names }: ReviewedChanges): WireView["changes"] => ({
  tasks: tasks.map(({ taskId, before, after, fields }) => ({
    ...{ taskId, before, after },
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
  names: [...names],
});

const wireCase = ({ caseId, versionId, outcome, resultId }: ReviewView["cases"][number]) => ({
  ...{ caseId, versionId, resultId },
  outcome: outcome === "unknown" ? ("no_result" as const) : outcome,
});

const wireAutomations = ({ moves, broken, blocked }: ReviewedAutomations): WireView["automations"] => ({
  changed: moves.map(({ automationId }) => automationId),
  broken: broken.map(wireRejection),
  blocked: blocked.map(({ automationId, blockers }) => ({ automationId, blockers: blockers.map(wireRejection) })),
});

export const wireView = (view: ReviewView): WireView => ({
  review: wireOpened(view.review),
  changes: wireChanges(view.changes),
  cases: view.cases.map(wireCase),
  automations: wireAutomations(view.automations),
  required: view.required.map(({ id, taskId, alias, connection, tool, contract, basis }) => ({
    ...{ itemId: id, taskId, alias, connectionId: connection, tool, contract, basis },
  })),
  acknowledged: [...view.acknowledged],
  notRequired: view.notRequired,
});
