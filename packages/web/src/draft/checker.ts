import { ApiError, type CheckAnswer, describe } from "../api/client.js";

const offText = "The server was started without --overlays, so Check and Run work only without changes";

/** Why a check failed, in the console's words; a server that takes no overlay says what that means. */
const checkFailure = (error: unknown) =>
  error instanceof ApiError && error.code === "overlays_off" ? offText : describe(error);

/** A body and the scope it is checked in, as one text, or none while nothing can be checked. */
const pairOf = (body: object | undefined, scope: string) => body && JSON.stringify([scope, body]);

/** The scope of a pair. */
const scopeOf = (pair: string | undefined) => pair && (JSON.parse(pair) as [string, object])[0];

/**
 * The checks of the working state, as `send` makes them: one at a time, the newest wanted going once the one in flight
 * answers. What is wanted is a body and the `scope` it is checked in, the commit or working tree, or nothing while the
 * draft is not read. A body wanted by typing goes `delayMs` after typing pauses, any other at once. An answer is current
 * only when its request was made for exactly the pair the caller wants as it renders, and after `reload` only once a
 * request sent after it answers; meanwhile the last answer of the same scope shows, and a failure alone.
 */
export function checker(send: (body: object) => Promise<CheckAnswer>, changed: () => void, delayMs = 1000) {
  let [wanted, answered, settled] = [undefined as string | undefined, undefined as string | undefined, ""];
  let data: CheckAnswer | undefined;
  let error: string | undefined;
  let [inFlight, due, reloads, cleared] = [false, false, 0, 0];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const go = () => {
    clearTimeout(timer);
    if (wanted === undefined) {
      return;
    }
    if (inFlight) {
      due = true;
      return;
    }
    const [pair, made] = [wanted, reloads];
    [inFlight, due] = [true, false];
    send((JSON.parse(pair) as [string, object])[1])
      .then(
        answer => {
          [data, error, answered, cleared] = [answer, undefined, pair, Math.max(cleared, made)];
        },
        (failure: unknown) => {
          [data, error, answered] = [undefined, checkFailure(failure), undefined];
        },
      )
      .finally(() => {
        [inFlight, settled] = [false, pair];
        if (due || wanted !== pair) {
          go();
        }
        changed();
      });
  };
  return {
    /** Check `body` in `scope`, after typing pauses when `typing`, or nothing for none; one already wanted is not sent again. */
    want: (body: object | undefined, typing: boolean, scope = "") => {
      const pair = pairOf(body, scope);
      if (pair === wanted) {
        return;
      }
      wanted = pair;
      clearTimeout(timer);
      if (pair !== undefined && typing) {
        timer = setTimeout(go, delayMs);
      } else {
        go();
      }
      changed();
    },
    /** Check what is wanted again, as after a failure; no answer is current until one sent from now on answers. */
    reload: () => {
      reloads++;
      go();
      changed();
    },
    /** Read what is wanted again, its last answer staying current meanwhile, as for a working tree shown again. */
    reread: () => {
      go();
      changed();
    },
    /** For `body` in `scope`, as the caller wants them now: the last answer of that scope or why its last check failed, and whether it is current. */
    state: (body: object | undefined, scope = "") => {
      const pair = pairOf(body, scope);
      return {
        ...(pair !== undefined &&
          scopeOf(settled) === scope && { ...(data && { data }), ...(error !== undefined && { error }) }),
        current: answered !== undefined && answered === pair && cleared === reloads,
        off: pair !== undefined && error === offText,
      };
    },
  };
}
