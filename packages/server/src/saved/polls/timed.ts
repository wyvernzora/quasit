import { logSink } from "../../server/log-sink.js";
import { reconcilePolls } from "../../store/polls/reconcile.js";
import { keepLookingAtLive } from "../timers/live.js";

import { asker } from "./ask.js";
import { type TimedAutomation, timedAutomations } from "./due.js";
import { savedPolls } from "./open.js";
import type { PollHost } from "./poll.js";

export interface Polls extends Pick<ReturnType<typeof savedPolls>, "poll" | "stop"> {
  /**
   * Tell that what is live has changed, or that something was installed, so that what could not be polled is asked for
   * again. Without it that is found within ten seconds.
   */
  readonly look: () => void;
  /** Ask for no more polls, stop those that go on, and resolve once nothing of them does. */
  readonly close: () => Promise<void>;
}

const unread = { level: "error", msg: "polls not read", code: "polls_unavailable" };

/**
 * Let go of the polls of the server before, and poll the saved automations in time until it is closed. Open it once
 * this server has the database lock and the installation, after what installs what is live and what carries out the
 * runs, and close it before them. It closes nothing that it is given. Rejects, and polls nothing, if those polls cannot
 * be let go.
 */
export async function openPolls(given: Omit<PollHost, "loading">): Promise<Polls> {
  const host = { ...given, log: logSink(given.log) };
  const { log, reads, transact } = host;
  await reconcilePolls(transact);
  const polls = savedPolls(host);
  const automationsNow = timedAutomations(reads);
  let automations: readonly TimedAutomation[] = [];
  const onBegun = () => {
    looking.look();
  };
  const ask = asker({ poll: request => polls.poll(request), log, onBegun });
  const looking = keepLookingAtLive({ log, unread }, async stopping => {
    automations = await automationsNow(automations);
    stopping.throwIfAborted();
    const now = performance.now();
    const due = automations.filter(({ timer }) => timer.dueAt <= now);
    due.sort((one, two) => one.timer.dueAt - two.timer.dueAt).forEach(ask);
    // One that is due still waits for another poll to begin, which ends the pause.
    return Math.min(...automations.map(({ timer }) => timer.dueAt).filter(dueAt => dueAt > now)) - now;
  });
  return {
    ...polls,
    look: () => {
      const now = performance.now();
      for (const { timer } of automations.filter(one => one.timer.canComeForward)) {
        timer.dueAt = Math.min(timer.dueAt, now);
      }
      looking.look();
    },
    close: async () => {
      await Promise.all([looking.stop(), polls.close()]);
    },
  };
}
