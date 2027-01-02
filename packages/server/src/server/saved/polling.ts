import { requestSender } from "@quasit/connections";
import { codes, QuasitError } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import type { SavedServices } from "../../api/saved/services.js";
import { unbounded } from "../../engine/inference-options.js";
import type { PollHost } from "../../saved/polls/poll.js";
import { openPolls, type Polls } from "../../saved/polls/timed.js";
import { requestStop } from "../../store/polls/stop.js";
import { keepLooking } from "../keep-looking.js";

import { laterMs, pausesMs, safeCode } from "./upkeep.js";

/** How long the close waits for polls, which a tool or the database can hold up. */
const patienceMs = 10_000;

type Given = Omit<PollHost, "loading" | "driver" | "sender" | "over">;

/** What is queued while the database lets nothing through ends once it is over. Each else holds up a close for seconds. */
const until =
  (over: AbortSignal, transact: PollHost["transact"]): PollHost["transact"] =>
  work =>
    transact(async transaction => {
      over.throwIfAborted();
      return work(transaction);
    });

/**
 * Poll until it is closed, once the polls of the server before could be let go, which is tried until it succeeds. The
 * sources have sandboxes and connections to models of their own, as the runs have, which this closes. `lost` resolves if
 * the lock is lost, with which no poll can be decided any more.
 */
export function keepPolling(given: Given, lost: Promise<void>) {
  const driver = createTypeScriptDriver({ timeoutMs: unbounded });
  const sender = requestSender();
  const over = new AbortController();
  const giveUp = () => {
    over.abort(new QuasitError(codes.unavailable, "No poll can be decided here any more"));
  };
  void lost.then(giveUp);
  const host = { ...given, transact: until(over.signal, given.transact), driver, sender, over: over.signal };
  let polls: Polls | undefined;
  let failed = 0;
  const opening = keepLooking(async stopping => {
    try {
      polls ??= await openPolls(host);
      await (stopping.aborted && polls.close());
      return unbounded;
    } catch (error) {
      if (failed === pausesMs.length && !stopping.aborted) {
        host.log({ level: "error", msg: "polls not opened", code: safeCode(error) });
      }
      failed += 1;
      return pausesMs[failed - 1] ?? laterMs;
    }
  });
  return {
    /** Nothing before they are open. */
    now: () => polls,
    look: () => polls?.look(),
    /** Stop them all at once, and wait until each has stored its end. Rejects if one has not within the patience. */
    close: async () => {
      const waited = Promise.withResolvers<"late">();
      const timer = setTimeout(waited.resolve, patienceMs, "late");
      const ended = await Promise.race([Promise.all([opening.stop(), polls?.close()]), waited.promise]);
      clearTimeout(timer);
      giveUp();
      await Promise.all([driver.close(), sender.close()]);
      if (ended === "late") {
        throw new QuasitError(codes.timeout, "The polls did not end in time");
      }
    },
  };
}

/** What a request asks of the polls. One can be stopped also while there are none, which the next server goes by. */
export const askedPolls = (now: () => Polls | undefined, transact: PollHost["transact"]): SavedServices["polls"] => ({
  poll: request => {
    const polls = now();
    if (!polls) {
      throw new QuasitError(codes.unavailable, "Nothing can be polled now");
    }
    return polls.poll(request);
  },
  stop: id => now()?.stop(id) ?? transact(({ db }) => requestStop(db, id)),
});
