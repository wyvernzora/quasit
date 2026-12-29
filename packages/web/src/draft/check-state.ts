import type { CheckAnswer, OverlayBody } from "@quasit/api";

import { scopeOf } from "./check-pair.js";

export const offText = "The server was started without --overlays, so Check and Run work only without changes";

/** What a checker's functions share: the pairs wanted, answered and settled, the last answer, and the request's turn. */
export interface CheckerState {
  wanted: string | undefined;
  answered: string | undefined;
  settled: string;
  data: CheckAnswer | undefined;
  error: string | undefined;
  inFlight: boolean;
  due: boolean;
  reloads: number;
  cleared: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** A checker's state before anything is wanted. */
export const checkerState = (): CheckerState => ({
  wanted: undefined,
  answered: undefined,
  settled: "",
  data: undefined,
  error: undefined,
  inFlight: false,
  due: false,
  reloads: 0,
  cleared: 0,
  timer: undefined,
});

/** What a checker sends with and tells of each change. */
export interface CheckerOptions {
  readonly send: (body: OverlayBody) => Promise<CheckAnswer>;
  readonly changed: () => void;
  readonly delayMs: number;
}

/** The last answer of `scope` for `pair`, or why its last check failed, and whether it is current. */
export function shownState(state: CheckerState, pair: string | undefined, scope: string) {
  return {
    ...(pair !== undefined &&
      scopeOf(state.settled) === scope && {
        ...(state.data && { data: state.data }),
        ...(state.error !== undefined && { error: state.error }),
      }),
    current: state.answered !== undefined && state.answered === pair && state.cleared === state.reloads,
    off: pair !== undefined && state.error === offText,
  };
}
