import { isDeepStrictEqual } from "node:util";

import type { Queryable } from "../../../store/queryable.js";
import { lockHeads } from "../../../store/saved/draft/heads.js";
import { holdsScope } from "../../../store/saved/validation/membership.js";
import { acquirePin, type Pin, readPin, releasePin, removeExpiredPins } from "../../../store/saved/validation/pins.js";
import { contextIdOf } from "../context.js";
import type { ExplicitScope } from "../queue.js";
import type { CheckRules } from "../rules.js";

/** Far longer than checks usually wait and take. One that takes longer still has to be asked for again. */
const pinLifetimeMs = 60 * 60_000;

/** One exact snapshot that someone wants a test or a review of, whatever the draft is by then. */
export interface CheckSelection {
  readonly actor: string;
  readonly snapshotId: string;
  readonly scope: ExplicitScope;
}

/** What one request of a check holds until its result was given out. */
export interface HeldSelection extends Pin {
  readonly pinId: string;
}

/** Why nobody gets a result. */
export type SelectionRefusal =
  | { readonly state: "refused"; readonly reason: "unauthorized" | "unknown member" }
  /** The snapshot is gone, or what it was to be checked against is another by now. */
  | { readonly state: "stale" }
  /** The request was not answered in time. */
  | { readonly state: "expired" };

/** One for each request, so that no caller can change what another gets. */
const unauthorized = () => Object.freeze({ state: "refused", reason: "unauthorized" } as const);

/** Pin the selection for this one request. An actor who may not is told nothing of the snapshot. */
export async function holdSelection(
  session: Queryable,
  rules: CheckRules,
  { actor, snapshotId, scope }: CheckSelection,
): Promise<({ readonly state: "held" } & HeldSelection) | SelectionRefusal> {
  await lockHeads(session);
  if (!(await rules.mayCheck(session, actor))) {
    return unauthorized();
  }
  const isInside = await holdsScope(session, snapshotId, scope);
  if (isInside === undefined) {
    return { state: "stale" };
  }
  if (!isInside) {
    return { state: "refused", reason: "unknown member" };
  }
  const contextId = contextIdOf(await rules.contextOf(session, scope));
  const pin = { request: { snapshotId, contextId, scope }, actor };
  await removeExpiredPins(session);
  const acquired = await acquirePin(session, pin, pinLifetimeMs);
  return acquired.status === "pinned" ? { state: "held", pinId: acquired.pinId, ...pin } : { state: "stale" };
}

/** Let go of the selection. Answers why its request may not have a result after all, or nothing if it may. */
export async function releaseSelection(
  session: Queryable,
  rules: CheckRules,
  { pinId, request, actor }: HeldSelection,
): Promise<SelectionRefusal | undefined> {
  await lockHeads(session);
  const pin = await readPin(session, pinId);
  await releasePin(session, pinId);
  if (!isDeepStrictEqual(pin, { request, actor })) {
    return { state: "expired" };
  }
  if (!(await rules.mayCheck(session, actor))) {
    return unauthorized();
  }
  const contextId = contextIdOf(await rules.contextOf(session, request.scope));
  return contextId === request.contextId ? undefined : { state: "stale" };
}
