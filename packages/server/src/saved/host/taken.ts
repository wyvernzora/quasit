import { digestOf } from "../../durable/admission/catalog.js";
import type { SavedRunBody } from "../../durable/frames/saved-run/body.js";
import type { Queryable } from "../../store/queryable.js";
import { admissionOf } from "../../store/saved/admitted/runs.js";
import { requireAdmitted } from "../read/argument.js";
import { RunRefusal } from "../read/refusal.js";

/** A run that was taken off its queue. */
export interface TakenRun {
  readonly id: string;
  readonly sealed: string;
  readonly body: SavedRunBody;
}

/** Refuse an argument that is not the one by which the run was admitted, and a run that is to be deleted. */
export async function refuseUnadmitted({ id, sealed, body }: TakenRun, db: Queryable) {
  const admission = await admissionOf(db, id);
  if (!admission) {
    throw new RunRefusal("not_admitted");
  }
  if (admission.isDeletionPlanned) {
    throw new RunRefusal("deletion_planned");
  }
  requireAdmitted({ digest: digestOf(sealed), selectors: body.selectors }, admission);
  if (body.workflow !== admission.automationId) {
    throw new RunRefusal("automation_mismatch");
  }
}
