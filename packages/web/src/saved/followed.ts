import type { SavedWorkspace, WorkspaceHeads } from "@quasit/api/internal";

import { ApiError, describe } from "../api/client.js";

import { createStore, type Read, type Store } from "./store.js";
import { isOfNow, onAnotherHistory, workspace } from "./workspace.js";

interface Source<Value> {
  /** What is read again when this changes, and not otherwise. */
  readonly keyOf: (now: SavedWorkspace) => string;
  /** `key` is what `keyOf` makes of a workspace that selects what was read, which can be another one than `now`. */
  readonly read: (now: SavedWorkspace) => Promise<Held<Value> & { readonly heads: WorkspaceHeads }>;
}

interface Held<Value> {
  readonly key: string;
  readonly value: Value;
}

export interface Followed<Value> extends Store<Read<Value>> {
  /** Read it again though nothing tells that it changed, and answer whether that could be done. Never rejects. */
  readonly refresh: () => Promise<boolean>;
}

const isStale = (error: unknown) => error instanceof ApiError && error.details.reason === "stale";

type Outcome<Value> = Held<Value> | { readonly error: string };

/** What one read came to, or nothing if the workspace moved meanwhile. */
async function readOnce<Value>(read: Source<Value>["read"], now: SavedWorkspace): Promise<Outcome<Value> | undefined> {
  try {
    const { heads, key, value } = await read(now);
    return isOfNow(heads) ? { key, value } : undefined;
  } catch (error) {
    return isStale(error) ? undefined : { error: describe(error) };
  }
}

const shownAfter = <Value>(outcome: Outcome<Value>, before: Read<Value>): Read<Value> =>
  "error" in outcome ? { ...before, error: outcome.error } : { value: outcome.value };

/** Call `follow` with each answer of the workspace, and until the first one tell `set` why there is none. */
function followWorkspace<Value>(set: (next: Read<Value>) => void, follow: () => void) {
  let isToldWhy = false;
  const hear = () => {
    const { value, error } = workspace.snapshot();
    if (!value && error !== undefined) {
      isToldWhy = true;
      set({ error });
    } else if (isToldWhy) {
      isToldWhy = false;
      set({});
    }
    follow();
  };
  const stop = workspace.subscribe(hear);
  hear();
  return stop;
}

/**
 * What is read whenever the workspace selects another one, while somebody listens. It is read one request after the
 * other, so an older answer never replaces a newer one. A read that failed, or that the workspace moved under, is made
 * again with the next poll.
 */
export function followed<Value>({ keyOf, read }: Source<Value>): Followed<Value> {
  let held: Held<Value> | undefined;
  let reading: Promise<void> | undefined;
  const { store, set } = createStore<Read<Value>>({}, (): (() => void) => followWorkspace(set, follow));
  const isHeld = () => held !== undefined;
  onAnotherHistory(() => {
    held = undefined;
    set({});
  });

  function follow() {
    const now = workspace.snapshot().value;
    if (!now || reading) {
      return;
    }
    if (held?.key !== keyOf(now)) {
      reading = readOnce(read, now).then(outcome => {
        reading = undefined;
        if (outcome) {
          held = "key" in outcome ? outcome : held;
          set(shownAfter(outcome, store.snapshot()));
        }
        if (workspace.snapshot().value !== now) {
          follow();
        }
      });
    } else if (store.snapshot().error !== undefined) {
      set({ value: held.value });
    }
  }

  async function refresh() {
    await reading;
    held = undefined;
    follow();
    await reading;
    return isHeld();
  }
  return { ...store, refresh };
}
