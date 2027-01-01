import { logSink } from "../../server/log-sink.js";
import { takeOverPolls } from "../../store/polls/reconcile.js";
import { keepLookingAtLive } from "../timers/live.js";

import { asker } from "./ask.js";
import { dueAt, type TimedWorkflow, timedWorkflows } from "./due.js";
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
 * Take over the polls of the server before, and poll the saved workflows in time until it is closed. Open it once the
 * database lock is held, after what installs what is live and what carries out the runs, and close it before them. It
 * closes nothing that it is given. Rejects, and polls nothing, if the polls cannot be taken over.
 */
export async function openPolls(given: Omit<PollHost, "loading">): Promise<Polls> {
  const host = { ...given, log: logSink(given.log) };
  const { log, reads, transact } = host;
  await takeOverPolls(transact);
  const polls = savedPolls(host);
  const workflowsNow = timedWorkflows(reads);
  let toldAt = -Infinity;
  const onSettled = () => {
    looking.look();
  };
  const ask = asker({ poll: request => polls.poll(request), log, onSettled });
  const looking = keepLookingAtLive({ log, unread }, async stopping => {
    const workflows = await workflowsNow();
    stopping.throwIfAborted();
    const now = performance.now();
    const isDue = (one: TimedWorkflow) => dueAt(one, toldAt) <= now;
    const due = workflows.filter(isDue).sort((one, two) => dueAt(one, toldAt) - dueAt(two, toldAt));
    due.forEach(ask);
    // One that is due still waits for another poll to settle, which ends the pause.
    const later = workflows.filter(one => !isDue(one));
    return Math.min(...later.map(one => dueAt(one, toldAt))) - now;
  });
  return {
    ...polls,
    look: () => {
      toldAt = performance.now();
      looking.look();
    },
    close: async () => {
      await Promise.all([looking.stop(), polls.close()]);
    },
  };
}
