import { useEffect, useSyncExternalStore } from "react";

import { get, type RunAnswer, type RunSummary } from "./api.js";
import { runPath } from "./api-path.js";
import { failedRunsPath } from "./attention.js";
import { attentionStore, unseen } from "./attention-store.js";
import { detailReader } from "./run-details.js";

/** The page's one store of the failed runs that need attention, which the badge and the Notifications screen share. */
export const attention = attentionStore({
  load: () => get<{ readonly runs: readonly RunSummary[] }>(failedRunsPath),
  now: Date.now,
  visible: () => document.visibilityState === "visible",
  storage: localStorage,
});

/** The details of the failed runs the Notifications screen lists, each read once while the page is loaded. */
export const details = detailReader(runId => get<RunAnswer>(runPath(runId)));

/** What the store holds of the failed runs that need attention, drawing again as it changes. */
export const useAttention = () => useSyncExternalStore(attention.subscribe, attention.snapshot);

/** How many things need attention: the failed runs, read from when the page loads, and the `problems`. */
export function useAttentionCount(problems: number) {
  useEffect(() => attention.start(), []);
  return unseen(useAttention()).length + problems;
}

/** The details read so far, drawing again as each is read. */
export function useDetails() {
  useSyncExternalStore(details.subscribe, details.snapshot);
  return details;
}
