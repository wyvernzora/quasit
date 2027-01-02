import type { RunsAsked } from "../../../runs/filter.js";
import { validText } from "../../../store/failure.js";
import type { RunAttributes } from "../../records.js";
import type { RunPageQuery } from "../metadata.js";

import type { ClassifiedStatus } from "./classification.js";

type RawStatuses = NonNullable<RunPageQuery["statuses"]>;

/** The library's statuses of a run that has not ended. */
export const unfinishedStatuses: RawStatuses = ["ENQUEUED", "DELAYED", "PENDING", "SUSPENDED"];

/** Every status of the library that a run can have which is classified as this. */
const rawStatuses: Record<ClassifiedStatus, RawStatuses | undefined> = {
  queued: ["ENQUEUED", "DELAYED"],
  running: ["PENDING"],
  stopping: ["PENDING"],
  // Also a status that this release of the library does not know, which it cannot be asked for.
  blocked: undefined,
  succeeded: ["SUCCESS"],
  skipped: ["SUCCESS"],
  failed: ["ERROR", "MAX_RECOVERY_ATTEMPTS_EXCEEDED", "CANCELLED"],
  cancelled: ["CANCELLED"],
  interrupted: ["ERROR", "MAX_RECOVERY_ATTEMPTS_EXCEEDED"],
};

/**
 * What the database can leave out for a filter. It keeps every run that matches once it is classified, and others too,
 * so the classified runs are still to be filtered. Refuses text that the database cannot hold.
 */
export function selectionFor(
  asked: RunsAsked,
  status?: ClassifiedStatus,
): Pick<RunPageQuery, "attributes" | "statuses"> {
  const statuses = status && rawStatuses[status];
  return { attributes: attributesFor(asked), ...(statuses && { statuses }) };
}

function attributesFor({ task, taskId, test, automation, origin }: RunsAsked): RunAttributes {
  validText(...[task, taskId, automation, origin].filter(text => text !== undefined));
  return {
    // An empty name also asks for the runs that have none.
    ...(task && { task }),
    ...(taskId !== undefined && { taskId }),
    ...(automation !== undefined && { workflowId: automation }),
    ...(origin !== undefined && { origin }),
    // A run that is no test need not say so, which the database would not find.
    ...(test === "true" && { test: true }),
  };
}
