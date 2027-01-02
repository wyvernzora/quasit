import type { RefObject } from "react";

import type { SavedRun } from "@quasit/api/internal";

import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { Reading } from "../controls/read-failure.js";
import type { useSay } from "../controls/toast.js";
import { live } from "../saved/members.js";
import { settings } from "../saved/settings.js";

import { seenToast } from "./attention.js";
import { markSeen } from "./seen.js";
import { endedRuns, notices } from "./use-attention.js";
import { readState, type Show } from "./words.js";
import { automationStates } from "./automation-states.js";

/** What the filter lists from: how each read stands, and what there is to tell of it. */
export function useReads(show: Show) {
  const reads = [
    { kind: "failed", what: "The failed runs", read: endedRuns.useSnapshot(), again: endedRuns.refresh },
    { kind: "problems", what: "The settings", read: settings.useSnapshot(), again: () => void settings.refresh() },
    { kind: "problems", what: "The tasks", read: live.useSnapshot(), again: () => void live.refresh() },
    {
      kind: "problems",
      what: "The state of the automations",
      read: automationStates.useSnapshot(),
      again: automationStates.refresh,
    },
    {
      kind: "problems",
      what: "The failures that wait to be told",
      read: notices.useSnapshot(),
      again: notices.refresh,
    },
  ].filter(({ kind }) => show === "all" || show === kind);
  return reads.map(({ what, read: { value, error }, again }) => {
    const state = readState(value, error);
    return { state, told: state !== "read" && <Reading key={what} what={what} error={error} onRetry={again} /> };
  });
}

/** Mark these failed runs as seen, with a toast that says how many. The button goes with them, and the focus to `heading`. */
export const markButton = (
  runs: readonly SavedRun[],
  say: ReturnType<typeof useSay>,
  heading: RefObject<HTMLElement | null>,
) => (
  <ConsoleButton
    look="now"
    onClick={() => {
      markSeen(runs);
      say(seenToast(runs.length));
      heading.current?.focus();
    }}
  >
    <Icon name="now" />
    Mark failed runs as seen
  </ConsoleButton>
);
