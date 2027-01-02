import type { SavedRun } from "@quasit/api/internal";

import { isTimes, storedValue } from "../reads/stored.js";
import { dayStart } from "../runs/words.js";
import { createStore } from "../saved/store.js";

import { endedAt } from "./attention.js";

/** Where the browser keeps them. */
export const seenKey = "quasit.notifications.seen";

// shortcut: seen is per browser, kept in its `localStorage`; once the server keeps it, this goes.
const kept = () => storedValue(localStorage.getItem(seenKey), {}, isTimes);

const { store, set } = createStore(kept(), () => {
  const changedElsewhere = () => {
    set(kept());
  };
  addEventListener("storage", changedElsewhere);
  return () => {
    removeEventListener("storage", changedElsewhere);
  };
});

/** When each run ended that was marked as seen on a page of this browser, by its ID. */
export const seen = store;

/** Mark these runs as seen. Marks of yesterday stay, since its runs can still be listed a while after midnight. */
export function markSeen(runs: readonly SavedRun[]) {
  const yesterday = dayStart(Date.now() - 86_400_000);
  const recent = Object.entries(kept()).filter(([, at]) => at >= yesterday);
  const marked = Object.fromEntries([...recent, ...runs.map(run => [run.runId, endedAt(run)] as const)]);
  localStorage.setItem(seenKey, JSON.stringify(marked));
  set(marked);
}
