import { keepLooking } from "../../server/keep-looking.js";
import type { Queryable } from "../../store/queryable.js";
import { activatedPair, settingsRow } from "../../store/saved/operations/live.js";
import type { LogEntry } from "../../triggers/run.js";
import { decodeSettings, type SavedWorkflow } from "../activate/settings/form.js";

/** How soon what could not be decided or read is looked at again. */
export const againMs = 1_000;
/** Bounds what a clock that was set, a process that slept or a change that nobody told of can cost. */
const longestPauseMs = 10_000;

/** The workflows of an activation, and the snapshot that has the tasks that they name. */
export interface LiveWorkflows {
  readonly snapshotId: string;
  readonly workflows: readonly SavedWorkflow[];
}

/** Keeps what it read last. What an activation selects never changes, so that is read again only for another one. */
export function readPerActivation<Live>(read: (db: Queryable, live: LiveWorkflows) => Live | Promise<Live>) {
  let last: { readonly activationId: string; readonly live: Live } | undefined;
  return async (db: Queryable, activationId: string): Promise<Live> => {
    if (last?.activationId !== activationId) {
      const { snapshotId, settingsId } = await activatedPair(db, activationId);
      const { workflows } = decodeSettings(await settingsRow(db, settingsId));
      last = { activationId, live: await read(db, { snapshotId, workflows }) };
    }
    return last.live;
  };
}

/**
 * Look as `keepLooking` does, after ten seconds at the latest. `look` may reject: it then looks again after a second,
 * and the log is told `unread` once until a look succeeds.
 */
export function keepLookingAtLive(
  { log, unread }: { readonly log: (entry: LogEntry) => void; readonly unread: LogEntry },
  look: (stopping: AbortSignal) => Promise<number>,
) {
  let isUnread = false;
  return keepLooking(async stopping => {
    try {
      const nextInMs = await look(stopping);
      isUnread = false;
      return Math.min(nextInMs, longestPauseMs);
    } catch {
      if (!isUnread && !stopping.aborted) {
        isUnread = true;
        log(unread);
      }
      return againMs;
    }
  });
}
