import { useState, useSyncExternalStore } from "react";

/** A form's state kept for the page `key` names. */
export interface Draft<T> {
  readonly key: string;
  readonly value: T;
}

/**
 * What `draft` is once the form `value` for the page `key` is saved: dropped when it still holds that form, kept
 * when it is another page's or was typed in since.
 */
export const afterSave = <T>(draft: Draft<T> | undefined, key: string, value: T) =>
  draft?.key === key && draft.value === value ? undefined : draft;

/** Holds a form's state outside any component, so that it outlives those that show it. */
export function draftHolder<T>() {
  let held: Draft<T> | undefined;
  const listeners = new Set<() => void>();
  return {
    held: () => held,
    hold: (next: Draft<T> | undefined) => {
      held = next;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * What a form holds, kept by `holder`, which outlives the form, so that the form's state survives its tab being
 * hidden: `initial` until it is set, for the page `key` names; another key starts again from its own `initial`, and
 * setting `undefined` drops what was set. `saved` drops a form once it is saved, if the draft still holds it.
 */
export function useHeldDraft<T>(holder: ReturnType<typeof draftHolder<T>>, key: string, initial: T | undefined) {
  const draft = useSyncExternalStore(holder.subscribe, holder.held, holder.held);
  const set = (value: T | undefined) => {
    if (value !== undefined) {
      holder.hold({ key, value });
    } else if (holder.held()?.key === key) {
      holder.hold(undefined);
    }
  };
  const saved = (value: T) => {
    holder.hold(afterSave(holder.held(), key, value));
  };
  return [draft?.key === key ? draft.value : initial, set, saved] as const;
}

/** The same, kept for as long as the component is mounted. */
export function useDraft<T>(key: string, initial: T | undefined) {
  const [holder] = useState(draftHolder<T>);
  return useHeldDraft(holder, key, initial);
}
