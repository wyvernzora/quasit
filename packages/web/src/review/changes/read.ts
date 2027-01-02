import { readVersions } from "../../saved/members.js";
import { openReviewNow, update } from "../opened/store.js";
import { failureText } from "../refusals.js";

/**
 * Read both versions of each task that the open review changes. They are kept with the review, since the draft can
 * have others soon, of which the review is not.
 */
export async function readChanged(reviewId: string): Promise<void> {
  const now = openReviewNow();
  if (!now?.examined || now.versions || now.review.reviewId !== reviewId) {
    return;
  }
  const { changes, review } = now.examined.view;
  const versionsOf = (side: "before" | "after") =>
    changes.tasks.flatMap(({ taskId, [side]: versionId }) => (versionId === null ? [] : [{ taskId, versionId }]));
  update(reviewId, { versionsError: undefined });
  try {
    const before = await readVersions({ activationId: review.liveId }, versionsOf("before"));
    const candidate = review.targetId === null ? {} : { activationId: review.targetId };
    const after = await readVersions(candidate, versionsOf("after"));
    const read = [...before, ...after].map(task => [task.versionId, task] as const);
    // An earlier attempt can have ended meanwhile, with a version that the draft has no more.
    update(reviewId, { versions: new Map([...(openReviewNow()?.versions ?? []), ...read]) });
  } catch (error) {
    update(reviewId, { versionsError: failureText(error) });
  }
}
