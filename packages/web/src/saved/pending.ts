import { draft, live, type Members } from "./members.js";
import type { Followed } from "./followed.js";
import { createStore } from "./store.js";
import { workspace } from "./workspace.js";

type Save = () => Promise<unknown>;

const { store, set } = createStore<ReadonlyMap<string, { readonly save: Save }>>(new Map());

/**
 * Say that what is typed in `place`, such as a task, is not saved yet, and what saves it. Call what it returns once that
 * is saved or dropped. It takes back nothing that was typed there since.
 */
export function setPending(place: string, save: Save): () => void {
  const typed = { save };
  set(new Map(store.snapshot()).set(place, typed));
  return () => {
    const places = new Map(store.snapshot());
    if (places.get(place) === typed) {
      places.delete(place);
      set(places);
    }
  };
}

/** Where something is typed that is not saved. */
export const pendingPlaces = () => [...store.snapshot().keys()];

export const isPending = () => store.snapshot().size > 0;

export const useIsPending = () => store.useSnapshot().size > 0;

/** Whether a set shows what is selected by now, which is read if it does not. */
async function isShown(set: Followed<Members>, selected: string | undefined) {
  const isRead = workspace.snapshot().error === undefined;
  return isRead && (set.snapshot().value?.snapshotId === selected || (await set.refresh()));
}

/** Whether `draft` shows the Draft that is saved by now, which is read if it does not. */
export const isDraftShown = () => isShown(draft, workspace.snapshot().value?.heads.draftId);

/** The same of `live` and what is live. */
export const isLiveShown = () => isShown(live, workspace.snapshot().value?.liveSnapshotId);

/** One place after the other, as what one saves can go by what another one saved. */
async function saveTyped() {
  for (const place of store.snapshot().keys()) {
    if (!(await isDraftShown())) {
      break;
    }
    const typed = store.snapshot().get(place);
    try {
      await typed?.save();
    } catch {
      // It stays typed, and the others are saved all the same.
    }
  }
  return !isPending();
}

let lastFlush = Promise.resolve(true);

/**
 * Save all that is typed, and answer whether nothing is left then, of what was typed meanwhile too. Before each place
 * is saved, `draft` shows what was saved until then. If it cannot be read, the rest stays typed.
 */
export function flush(): Promise<boolean> {
  lastFlush = lastFlush.then(saveTyped);
  return lastFlush;
}
