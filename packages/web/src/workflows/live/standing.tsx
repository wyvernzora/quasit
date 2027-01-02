import type { SavedWorkflowState } from "@quasit/api/internal";

import { ReadFailure } from "../../controls/read-failure.js";
import { workflowStates } from "../../notifications/workflow-states.js";
import { settings } from "../../saved/settings.js";
import { liveName } from "../change/faults.js";

import { type Reason, reasonsFor } from "./blockers.js";
import type { LiveWorkflow } from "./entries.js";

interface Standing {
  /** Why it cannot be started or polled, or none of that as far as is known. */
  readonly reasons: readonly Reason[];
}

const standingOf = (state: SavedWorkflowState): Standing => ({ reasons: reasonsFor(state, liveName) });

/** How a live workflow stands, as the server told last. */
export function useStanding({ workflowId }: LiveWorkflow): Standing {
  const { value } = workflowStates.useSnapshot();
  const state = value?.workflows.find(one => one.workflowId === workflowId);
  return state ? standingOf(state) : { reasons: [] };
}

/** That it is not known how workflows stand, unless the page says already that the server could not be asked. */
export function StandingUnread({ what }: { readonly what: string }) {
  const { error } = workflowStates.useSnapshot();
  const isToldWhy = settings.useSnapshot().error !== undefined;
  return error !== undefined && !isToldWhy && <ReadFailure {...{ what, error }} onRetry={workflowStates.refresh} />;
}
