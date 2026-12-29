import { useSyncExternalStore } from "react";

import type { CheckFound } from "../check-words.js";

/** What the blocking dialog says while a publish is in flight or its outcome is open. */
export type Dialog =
  | { readonly kind: "publishing" }
  | {
      /** The draft was read and is not published so far, or could not be read. */
      readonly kind: "unconfirmed" | "unknown";
      /** A read that one of its buttons began is in flight. */
      readonly reading: boolean;
      /** Reads the draft and judges the same publish again. */
      readonly again: () => void;
    };

/** Why the server refused, shown while the draft stays at `version`. */
export interface Refusal {
  readonly version: number;
  readonly text: string;
  /** The check that refused it. */
  readonly check?: CheckFound;
}

/** What takes the focus once the dialog has closed. */
export type FocusTarget = "title" | "refusal";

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

/** Go to `next`, which holds all that still stands: what it leaves out is over. */
export function enter(next: FlightState) {
  state = next;
  for (const listener of listeners) {
    listener();
  }
}

export const flightState = () => state;

/** The publish in flight and what the last one came to, for a component, which renders again when it changes. */
export const useFlight = () => useSyncExternalStore(subscribe, flightState);

/** The refusal that stands over a draft at `version`: another version of the draft clears it. */
export const standing = ({ refusal }: FlightState, version: number) =>
  refusal?.version === version ? refusal : undefined;

/** The focus was put where it was wanted. */
export function focused() {
  const { dialog, refusal } = state;
  enter({ ...(dialog && { dialog }), ...(refusal && { refusal }) });
}
