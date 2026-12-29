import type { CheckAnswer, OverlayBody } from "@quasit/api";

import { ApiError, describe } from "../api/client.js";

import { pairOf } from "./check-pair.js";
import { type CheckerOptions, type CheckerState, checkerState, offText, shownState } from "./check-state.js";

/** Why a check failed, in the console's words; a server that takes no overlay says what that means. */
const checkFailure = (error: unknown) =>
  error instanceof ApiError && error.code === "overlays_off" ? offText : describe(error);

/** Send what is wanted unless a check is in flight, which sends it again once it answers. */
function sendWanted(state: CheckerState, options: CheckerOptions) {
  const { send, changed } = options;
  clearTimeout(state.timer);
  if (state.wanted === undefined) {
    return;
  }
  if (state.inFlight) {
    state.due = true;
    return;
  }
  const pair = state.wanted;
  const reloadsAtSend = state.reloads;
  state.inFlight = true;
  state.due = false;
  send((JSON.parse(pair) as [string, OverlayBody])[1])
    .then(
      answer => {
        state.data = answer;
        state.error = undefined;
        state.answered = pair;
        state.cleared = Math.max(state.cleared, reloadsAtSend);
      },
      (failure: unknown) => {
        state.data = undefined;
        state.error = checkFailure(failure);
        state.answered = undefined;
      },
    )
    .finally(() => {
      state.inFlight = false;
      state.settled = pair;
      if (state.due || state.wanted !== pair) {
        sendWanted(state, options);
      }
      changed();
    });
}

/** Want `pair`, sent once typing pauses when `typing`, else at once. */
function want(state: CheckerState, options: CheckerOptions, pair: string | undefined, typing: boolean) {
  const { changed } = options;
  if (pair === state.wanted) {
    return;
  }
  state.wanted = pair;
  clearTimeout(state.timer);
  if (pair !== undefined && typing) {
    state.timer = setTimeout(() => {
      sendWanted(state, options);
    }, options.delayMs);
  } else {
    sendWanted(state, options);
  }
  changed();
}

/**
 * The checks of the working state, as `send` makes them: one at a time, the newest wanted going once the one in flight
 * answers. What is wanted is a body and the `scope` it is checked in, the commit or working tree, or nothing while the
 * draft is not read. A body wanted by typing goes `delayMs` after typing pauses, any other at once. An answer is current
 * only when its request was made for exactly the pair the caller wants as it renders, and after `reload` only once a
 * request sent after it answers; meanwhile the last answer of the same scope shows, and a failure alone.
 */
export function checker(send: (body: OverlayBody) => Promise<CheckAnswer>, changed: () => void, delayMs = 1000) {
  const state = checkerState();
  const options = { send, changed, delayMs };
  return {
    /** Check `body` in `scope`, after typing pauses when `typing`, or nothing for none; one already wanted is not sent again. */
    want: (body: object | undefined, typing: boolean, scope = "") => {
      want(state, options, pairOf(body, scope), typing);
    },
    /** Check what is wanted again, as after a failure; no answer is current until one sent from now on answers. */
    reload: () => {
      state.reloads++;
      sendWanted(state, options);
      changed();
    },
    /** Read what is wanted again, its last answer staying current meanwhile, as for a working tree shown again. */
    reread: () => {
      sendWanted(state, options);
      changed();
    },
    /** For `body` in `scope`, as the caller wants them now: the last answer of that scope or why its last check failed, and whether it is current. */
    state: (body: object | undefined, scope = "") => shownState(state, pairOf(body, scope), scope),
  };
}
