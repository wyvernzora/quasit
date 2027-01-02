import type { SavedAutomationState } from "@quasit/api/internal";

import { ReadFailure } from "../../controls/read-failure.js";
import { automationStates } from "../../notifications/automation-states.js";
import { useHeldText } from "../../saved/held.js";
import { settings } from "../../saved/settings.js";
import { workspace } from "../../saved/workspace.js";
import { liveName } from "../change/faults.js";

import { type Reason, reasonsFor } from "./blockers.js";
import type { LiveAutomation } from "./entries.js";

interface Standing {
  /** Why it cannot be started or polled, or none of that as far as is known. */
  readonly reasons: readonly Reason[];
  /** When its schedule starts it next, if it does. */
  readonly nextAt?: number | undefined;
}

/** The next time that starts something. The states can be a minute old, so some of their times can be over. */
export const nextAtOf = ({ enabled, isReady, schedule }: SavedAutomationState, now: number) =>
  enabled && isReady
    ? schedule?.next.find(({ at, suppressedBy }) => at > now && suppressedBy === undefined)?.at
    : undefined;

/** How a live automation stands, as the server told last, or nothing if it could not be asked since another is live. */
export function useStanding({ automationId, enabled }: LiveAutomation): Standing {
  const { value, error } = automationStates.useSnapshot();
  const isOld = value?.activationId !== workspace.useSnapshot().value?.heads.liveId;
  const isHeld = useHeldText() !== undefined;
  const state = value?.automations.find(one => one.automationId === automationId);
  if (!state || (isOld && error !== undefined)) {
    return { reasons: [] };
  }
  const nextAt = enabled && !isHeld ? nextAtOf(state, Date.now()) : undefined;
  return { reasons: reasonsFor(state, liveName), nextAt };
}

/** That it is not known how automations stand, unless the page says already that the server could not be asked. */
export function StandingUnread({ what }: { readonly what: string }) {
  const { error } = automationStates.useSnapshot();
  const isToldWhy = settings.useSnapshot().error !== undefined;
  return error !== undefined && !isToldWhy && <ReadFailure {...{ what, error }} onRetry={automationStates.refresh} />;
}
