import { codes, QuasitError } from "@quasit/core";

import { boundedReads } from "../../durable/history/bounded-reads.js";
import { keepLooking } from "../../server/keep-looking.js";
import { logSink } from "../../server/log-sink.js";
import type { FailureKey } from "../../store/notices/events.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import { seeEndedRuns, type SeeingEnds } from "../episodes/ended-runs.js";

import { type DecidingAll, PendingNotices } from "./pending.js";
import { tryingOn } from "./trying.js";

/** What tells of the failures of saved runs. None of it is closed here. */
export interface Telling extends DecidingAll, SeeingEnds {}

/** Nobody tells of a run that the library ends in its queue, or of what has become live. */
const pauseMs = 1_000;
/** After this, what waits is decided again though nothing else is live. */
const waitingMs = 60_000;
/** A client of the library can repeat a listing whose connection was lost until the database is back. */
const listingMs = 5_000;

/** As this library, but a listing without an answer in time fails, as does every other until it has ended. */
function inTime(library: Telling["library"]): Telling["library"] {
  const bounded = boundedReads({ maxConcurrent: 1, timeoutMs: listingMs });
  return {
    listWorkflows: async filter => {
      const runs = await bounded(() => library.listWorkflows(filter));
      if (!runs) {
        throw new QuasitError(codes.unavailable, "The runs could not be listed");
      }
      return runs;
    },
  };
}

/**
 * See to it that each run that ends is looked at once, and that each failure is decided once, until `close` is called.
 * What fails is tried again. After a lost commit it stops by itself, as the server's lock is lost then, of which whoever
 * holds that is told.
 */
export function keepTelling(given: Telling) {
  const telling = { ...given, log: logSink(given.log), library: inTime(given.library) };
  const trying = tryingOn(telling.log);
  const notices = new PendingNotices(telling, trying);
  /** Whether there may be a failure that was not there at the last pass. */
  let isAsked = true;
  let waiting = { liveId: "", until: 0 };
  const decideDue = async (stopping: AbortSignal) => {
    const heads = await trying({ msg: "what is live not read" }, () => readHeads(telling.reads));
    const pass = { isOther: heads?.liveId !== waiting.liveId, isDue: performance.now() >= waiting.until, stopping };
    if (!heads || !(isAsked || pass.isOther || pass.isDue)) {
      return;
    }
    isAsked = false;
    const isThrough = await notices.decideAll(pass);
    isAsked ||= !isThrough;
    if (isThrough && (pass.isOther || pass.isDue)) {
      waiting = { liveId: heads.liveId, until: performance.now() + waitingMs };
    }
  };
  const looking = keepLooking(async stopping => {
    try {
      isAsked = (await seeEndedRuns(telling, trying, stopping)) || isAsked;
      if (!stopping.aborted) {
        await decideDue(stopping);
      }
    } catch {
      // Nothing but a lost commit comes out of what is tried.
      void looking.stop();
    }
    return pauseMs;
  });
  return {
    /** Say that a run may have ended or that something else is live. */
    look: looking.look,
    /** Say that the failure of something else than a run was stored. */
    ask: () => {
      isAsked = true;
      looking.look();
    },
    /** What an operator can repair so that this failure can be told. Undefined if nothing is known to block it. */
    blockers: (failure: FailureKey) => notices.blockers(failure),
    /** Begin with no other run or failure, and wait for the one under way. The next start goes on with the rest. */
    close: looking.stop,
  };
}
