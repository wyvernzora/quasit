import { codes, QuasitError } from "@quasit/core";

import { oneAtATime } from "../../server/one-at-a-time.js";
import type { PollRequest } from "../../store/polls/reserve.js";
import { requestStop } from "../../store/polls/stop.js";

import { type CarriedPoll, carryOutPoll } from "./carry-out.js";
import type { PollHost } from "./poll.js";

interface Running {
  readonly id: string;
  readonly control: AbortController;
  readonly settled: Promise<void>;
}

/** The polls of this process, each of which somebody asks for. Nothing of them goes on in another one. */
export function savedPolls(given: Omit<PollHost, "loading">) {
  const host = { ...given, loading: oneAtATime() };
  const running = new Set<Running>();
  let isClosed = false;
  const stopSources = (isMeant: (poll: Running) => boolean) => {
    [...running].filter(isMeant).forEach(({ control }) => {
      control.abort(new QuasitError(codes.cancelled, "The poll was stopped"));
    });
  };
  return {
    /** Carry out a poll, once however often it is asked for. Only the first answer tells of the whole poll. */
    poll(request: PollRequest): CarriedPoll {
      if (isClosed) {
        throw new QuasitError(codes.closed, "The polls are closed");
      }
      const control = new AbortController();
      const carried = carryOutPoll(host, request, control.signal);
      const poll = { id: request.decisionId, control, settled: carried.settled };
      running.add(poll);
      void carried.settled.then(() => running.delete(poll));
      return carried;
    },
    /** Record that a poll is to stop, and end its source here. Answers how it stood, or nothing if there is none. */
    async stop(decisionId: string) {
      try {
        return await host.transact(({ db }) => requestStop(db, decisionId));
      } finally {
        stopSources(({ id }) => id === decisionId);
      }
    },
    /**
     * Take no more polls, stop those that go on, and resolve once nothing of them does. A tool that does not let go
     * keeps this waiting, so whoever calls it says for how long.
     */
    async close() {
      isClosed = true;
      stopSources(() => true);
      await Promise.all([...running].map(({ settled }) => settled));
    },
  };
}
