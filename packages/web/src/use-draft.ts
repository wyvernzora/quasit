import { useState } from "react";

/** A form's state kept for the page `key` names. */
interface Draft<T> {
  readonly key: string;
  readonly value: T;
}

/**
 * What `draft` is once the form `value` for the page `key` is saved: dropped when it still holds that form, kept
 * when it is another page's or was typed in since.
 */
export const afterSave = <T>(draft: Draft<T> | undefined, key: string, value: T) =>
  draft?.key === key && draft.value === value ? undefined : draft;

/**
 * What a form holds, kept by a component that outlives the form, so that the form's state survives its tab being
 * hidden: `initial` until it is set, for the page `key` names; another key starts again from its own `initial`, and
 * setting `undefined` drops what was set. `saved` drops a form once it is saved, if the draft still holds it.
 */
export function useDraft<T>(key: string, initial: T | undefined) {
  const [draft, setDraft] = useState<Draft<T>>();
  const set = (value: T | undefined) => {
    setDraft(value === undefined ? undefined : { key, value });
  };
  const saved = (value: T) => {
    setDraft(previous => afterSave(previous, key, value));
  };
  return [draft?.key === key ? draft.value : initial, set, saved] as const;
}
