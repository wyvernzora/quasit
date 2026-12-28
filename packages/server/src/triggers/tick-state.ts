import type { Json } from "@quasit/core";

import type { TickContext } from "./run.js";

export type TriggerState = Awaited<ReturnType<TickContext["store"]["get"]>>;

export const withCursor = (cursor: Json | undefined) => cursor !== undefined && { cursor };

/** Put the state from before the tick back, and cancel the tick. */
export function restoreBefore(
  store: TickContext["store"],
  stateKey: string,
  before: TriggerState,
  cancelled: () => "cancelled",
) {
  return async () => {
    await store.set(stateKey, before ?? {});
    return cancelled();
  };
}

/** The cursor of the next poll: the one the poll returned, or else the one it was given. */
export function nextCursor(polled: { cursor?: Json }, previous: Json | undefined) {
  return polled.cursor !== undefined ? polled.cursor : previous;
}
