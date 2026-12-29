import { useSyncExternalStore } from "react";

import { type DraftState, holdDraft } from "../../draft/store.js";
import type { CheckFound } from "../check-words.js";

/** What the blocking dialog says while a publish or a rebase is in flight, and what its buttons do. */
export type Dialog =
  | { readonly kind: "publishing" | "rebasing" }
  | {
      /** What the outcome is shown on could not be read: what is known without it, what it is, and why. */
      readonly kind: "unread";
      readonly known: string;
      readonly what: string;
      readonly error: string;
      /** The read that `again` began is in flight, which turns the buttons off. */
      readonly reading: boolean;
      readonly again: () => void;
    }
  | {
      /** A publish got no answer, and the draft is not published so far. */
      readonly kind: "unconfirmed";
      readonly reading: boolean;
      readonly again: () => void;
      readonly close: () => void;
    }
  | {
      /** A publish got no answer, and the draft has moved on, so that it cannot tell. */
      readonly kind: "moved";
      readonly close: () => void;
    };

/** Why the server refused, shown while the draft stays at `version` and the page shows `commit`. */
export interface Refusal {
  readonly version: number;
  readonly commit: string | undefined;
  readonly title: string;
  readonly text: string;
  /** The check that refused it. */
  readonly check?: CheckFound;
  /** A rebase may resolve it. */
  readonly rebase?: true;
}

/** What takes the focus once the dialog has closed. */
export type FocusTarget = "title" | "refusal" | "publish";

export interface FlightState {
  readonly dialog?: Dialog;
  readonly refusal?: Refusal;
  readonly focus?: FocusTarget;
}

let state: FlightState = {};
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/**
 * Go to `next`, which holds all that still stands: what it leaves out is over. While a dialog is open, only the flight
 * itself reads the draft, so that no other read stands in for its own.
 */
export function enter(next: FlightState) {
  state = next;
  holdDraft(next.dialog !== undefined);
  for (const listener of listeners) {
    listener();
  }
}

export const flightState = () => state;

/** The publish in flight and what the last one came to, for a component, which renders again when it changes. */
export const useFlight = () => useSyncExternalStore(subscribe, flightState);

/** The refusal that stands over the draft on a page that shows `commit`, none while a change of the draft is not stored. */
export const standing = (
  { refusal }: FlightState,
  { version, saving }: Pick<DraftState, "version" | "saving">,
  commit: string | undefined,
) => (!saving && refusal?.version === version && refusal.commit === commit ? refusal : undefined);

/**
 * The review rendered `seen` and shows all it has once `shown`: a focus that no target took by then is not kept for a
 * later visit. One set since `seen` is for a later render, whose targets have not had it yet.
 */
export function dropFocus(seen: FlightState, shown: boolean) {
  if (shown && state === seen && seen.focus !== undefined && seen.dialog === undefined) {
    focused();
  }
}

/** The focus was put where it was wanted. */
export function focused() {
  const { dialog, refusal } = state;
  enter({ ...(dialog && { dialog }), ...(refusal && { refusal }) });
}
